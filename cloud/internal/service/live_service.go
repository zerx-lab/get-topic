package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
)

// liveOnlineWindow is how recently a session must have heartbeat
// (SyncLiveSession) to be reported as online.
const liveOnlineWindow = 15 * time.Second

// liveSessionWindow bounds ListLiveSessions to recently active sessions, so a
// room's history doesn't accumulate forever in the admin list.
const liveSessionWindow = time.Hour

// liveTokenMaxAttempts bounds retries when a freshly generated session token
// collides with an existing one (astronomically unlikely at 256 bits of
// entropy, but cheap to guard against).
const liveTokenMaxAttempts = 3

// LiveService implements zerxv1connect.LiveServiceHandler: the real-time
// answering channel between the browser plugin and the admin UI (see
// proto/zerx/v1/live.proto).
type LiveService struct {
	db    *gorm.DB
	media *media.Media
}

var _ zerxv1connect.LiveServiceHandler = (*LiveService)(nil)

// NewLiveService constructs the live session handler.
func NewLiveService(db *gorm.DB, m *media.Media) *LiveService {
	return &LiveService{db: db, media: m}
}

// OpenLiveSession is called by the browser plugin (public, authorized by the
// exam room code) once it detects a quiz page. No audit record is written:
// there is no logged-in user to attribute it to.
func (s *LiveService) OpenLiveSession(ctx context.Context, req *connect.Request[zerxv1.OpenLiveSessionRequest]) (*connect.Response[zerxv1.OpenLiveSessionResponse], error) {
	room, err := findExamRoomByCode(ctx, s.db, req.Msg.GetExamCode())
	if err != nil {
		return nil, err
	}

	sess := model.LiveSession{
		ExamRoomID:  room.ID,
		ClientLabel: req.Msg.GetClientLabel(),
		PageURL:     req.Msg.GetPageUrl(),
		PageTitle:   req.Msg.GetPageTitle(),
		Assisting:   false,
		LastSeenAt:  time.Now(),
	}

	var createErr error
	for range liveTokenMaxAttempts {
		token, err := model.NewLiveToken()
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		sess.Token = token
		createErr = gorm.G[model.LiveSession](s.db).Create(ctx, &sess)
		if createErr == nil {
			break
		}
		if !isDuplicateKeyErr(createErr) {
			return nil, connect.NewError(connect.CodeInternal, createErr)
		}
	}
	if createErr != nil {
		return nil, connect.NewError(connect.CodeInternal, fmt.Errorf("generate unique live token: %w", createErr))
	}

	return connect.NewResponse(&zerxv1.OpenLiveSessionResponse{SessionId: sess.ID, SessionToken: sess.Token}), nil
}

// SyncLiveSession is called by the browser plugin every few seconds (public,
// authorized by the session token from OpenLiveSession). It doubles as
// heartbeat, page/report pointer update, user answer upload, and remote
// answer download. No audit record is written: there is no logged-in user to
// attribute it to.
func (s *LiveService) SyncLiveSession(ctx context.Context, req *connect.Request[zerxv1.SyncLiveSessionRequest]) (*connect.Response[zerxv1.SyncLiveSessionResponse], error) {
	sess, err := gorm.G[model.LiveSession](s.db).Where("token = ?", req.Msg.GetSessionToken()).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// The cloud always mirrors report_id (0 = no current report), so it never
	// shows a stale page; a non-zero id must belong to this session.
	reportID := req.Msg.GetReportId()
	if reportID > 0 {
		rep, err := gorm.G[model.Report](s.db).Where("id = ?", reportID).First(ctx)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("report not found"))
			}
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if rep.SessionID == nil || *rep.SessionID != sess.ID {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("report does not belong to this session"))
		}
	}

	newAckSeq := sess.NavAckSeq
	if ackSeq := req.Msg.GetNavAckSeq(); ackSeq > 0 {
		newAckSeq = min(max(sess.NavAckSeq, ackSeq), sess.NavSeq)
	}

	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{
			"page_url":     req.Msg.GetPageUrl(),
			"page_title":   req.Msg.GetPageTitle(),
			"last_seen_at": time.Now(),
			"nav_ack_seq":  newAckSeq,
		}
		if reportID > 0 {
			updates["current_report_id"] = reportID
		} else {
			updates["current_report_id"] = nil
		}
		if err := tx.Model(&model.LiveSession{}).Where("id = ?", sess.ID).Updates(updates).Error; err != nil {
			return err
		}

		for _, ans := range req.Msg.GetAnswers() {
			q, err := gorm.G[model.Question](tx).Where("id = ?", ans.GetQuestionId()).First(ctx)
			if err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					continue // stale question id from a delta the plugin still holds
				}
				return err
			}
			if q.ReportID != reportID {
				continue // not the session's current report; ignore
			}
			if err := tx.Model(&model.Question{}).Where("id = ?", q.ID).Updates(map[string]any{
				"user_answer": ans.GetUserAnswer(),
			}).Error; err != nil {
				return err
			}
		}

		return nil
	})
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	resp := &zerxv1.SyncLiveSessionResponse{Assisting: sess.Assisting}
	if sess.Assisting && reportID > 0 {
		remote, err := gorm.G[model.Question](s.db).
			Where("report_id = ? AND remote_answer IS NOT NULL AND remote_answer <> ''", reportID).
			Find(ctx)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, q := range remote {
			la := &zerxv1.LiveAnswer{QuestionId: q.ID, Note: q.RemoteNote}
			if q.RemoteAnswer != nil {
				la.Answer = *q.RemoteAnswer
			}
			if q.RemoteAnsweredAt != nil {
				la.UpdatedAt = q.RemoteAnsweredAt.Format(time.RFC3339)
			}
			resp.Answers = append(resp.Answers, la)
		}
	}
	if sess.Assisting && sess.NavSeq > newAckSeq {
		resp.Nav = &zerxv1.LiveNav{Seq: sess.NavSeq, Kind: sess.NavKind, Index: sess.NavIndex}
	}

	return connect.NewResponse(resp), nil
}

// ListLiveSessions returns sessions of a room seen within liveSessionWindow,
// online first, then most recent heartbeat.
func (s *LiveService) ListLiveSessions(ctx context.Context, req *connect.Request[zerxv1.ListLiveSessionsRequest]) (*connect.Response[zerxv1.ListLiveSessionsResponse], error) {
	roomID := req.Msg.GetExamRoomId()
	if _, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", roomID).First(ctx); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("exam room not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	now := time.Now()
	sessions, err := gorm.G[model.LiveSession](s.db).
		Where("exam_room_id = ? AND last_seen_at >= ?", roomID, now.Add(-liveSessionWindow)).
		Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	online := make(map[uint64]bool, len(sessions))
	for _, sess := range sessions {
		online[sess.ID] = now.Sub(sess.LastSeenAt) <= liveOnlineWindow
	}
	sort.SliceStable(sessions, func(i, j int) bool {
		oi, oj := online[sessions[i].ID], online[sessions[j].ID]
		if oi != oj {
			return oi
		}
		return sessions[i].LastSeenAt.After(sessions[j].LastSeenAt)
	})

	out := make([]*zerxv1.LiveSession, 0, len(sessions))
	for _, sess := range sessions {
		out = append(out, toProtoLiveSession(sess, online[sess.ID]))
	}

	return connect.NewResponse(&zerxv1.ListLiveSessionsResponse{Sessions: out}), nil
}

// GetLiveSession returns a session, its current report (with screenshot URL),
// and the current report's questions ordered by index then id.
func (s *LiveService) GetLiveSession(ctx context.Context, req *connect.Request[zerxv1.GetLiveSessionRequest]) (*connect.Response[zerxv1.GetLiveSessionResponse], error) {
	sess, err := gorm.G[model.LiveSession](s.db).Where("id = ?", req.Msg.GetSessionId()).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	online := time.Since(sess.LastSeenAt) <= liveOnlineWindow
	resp := &zerxv1.GetLiveSessionResponse{Session: toProtoLiveSession(sess, online)}

	if sess.CurrentReportID != nil {
		rep, err := gorm.G[model.Report](s.db).Where("id = ?", *sess.CurrentReportID).First(ctx)
		switch {
		case err == nil:
			room, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", sess.ExamRoomID).First(ctx)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}

			var screenshotFile *model.File
			if rep.ScreenshotFileID != nil {
				f, err := gorm.G[model.File](s.db).Where("id = ?", *rep.ScreenshotFileID).First(ctx)
				switch {
				case err == nil:
					screenshotFile = &f
				case !errors.Is(err, gorm.ErrRecordNotFound):
					return nil, connect.NewError(connect.CodeInternal, err)
				}
			}
			count, err := gorm.G[model.Question](s.db).Where("report_id = ?", rep.ID).Count(ctx, "id")
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			resp.Report = toProtoReport(rep, screenshotFile, count, s.media)

			questions, err := gorm.G[model.Question](s.db).Where("report_id = ?", rep.ID).Find(ctx)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			sortQuestionsByIndex(questions)
			out := make([]*zerxv1.Question, 0, len(questions))
			for _, q := range questions {
				out = append(out, toProtoQuestion(q, room.Name, rep.URL, rep.Title))
			}
			resp.Questions = out
		case !errors.Is(err, gorm.ErrRecordNotFound):
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		// NotFound (e.g. the current report was soft-deleted): leave Report/Questions unset.
	}

	return connect.NewResponse(resp), nil
}

// SetLiveAssisting selects (or releases) the session an operator is
// remote-controlling. At most one session per exam room may be assisting at
// a time: turning it on for one session clears it for every other session of
// the same room, in the same transaction.
func (s *LiveService) SetLiveAssisting(ctx context.Context, req *connect.Request[zerxv1.SetLiveAssistingRequest]) (*connect.Response[zerxv1.LiveSession], error) {
	id := req.Msg.GetSessionId()
	assisting := req.Msg.GetAssisting()

	sess, err := gorm.G[model.LiveSession](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if assisting {
			if err := tx.Model(&model.LiveSession{}).
				Where("exam_room_id = ? AND id <> ?", sess.ExamRoomID, id).
				Updates(map[string]any{"assisting": false}).Error; err != nil {
				return err
			}
		}
		return tx.Model(&model.LiveSession{}).Where("id = ?", id).Updates(map[string]any{"assisting": assisting}).Error
	})
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}
	sess.Assisting = assisting

	audit.Record(ctx, auditJSON(map[string]any{
		"after": map[string]any{"id": sess.ID, "exam_room_id": sess.ExamRoomID, "assisting": assisting},
	}))
	online := time.Since(sess.LastSeenAt) <= liveOnlineWindow
	return connect.NewResponse(toProtoLiveSession(sess, online)), nil
}

// DeleteLiveSession hard-deletes a connection. Reports keep their session_id
// (dangling is fine: it is only a provenance pointer); the plugin gets
// NotFound on its next sync and opens a fresh session.
func (s *LiveService) DeleteLiveSession(ctx context.Context, req *connect.Request[zerxv1.DeleteLiveSessionRequest]) (*connect.Response[zerxv1.DeleteLiveSessionResponse], error) {
	id := req.Msg.GetSessionId()
	sess, err := gorm.G[model.LiveSession](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := s.db.WithContext(ctx).Where("id = ?", id).Delete(&model.LiveSession{}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{
		"before": map[string]any{"id": sess.ID, "exam_room_id": sess.ExamRoomID, "client_label": sess.ClientLabel},
	}))
	return connect.NewResponse(&zerxv1.DeleteLiveSessionResponse{}), nil
}

// SetLiveAnswer sets (or, with an empty answer, clears) the operator's remote
// answer for one question.
func (s *LiveService) SetLiveAnswer(ctx context.Context, req *connect.Request[zerxv1.SetLiveAnswerRequest]) (*connect.Response[zerxv1.SetLiveAnswerResponse], error) {
	id := req.Msg.GetQuestionId()
	if _, err := gorm.G[model.Question](s.db).Where("id = ?", id).First(ctx); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("question not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	answer := req.Msg.GetAnswer()
	note := req.Msg.GetNote()
	updates := map[string]any{
		"remote_note":        note,
		"remote_answered_at": time.Now(),
	}
	if answer == "" {
		updates["remote_answer"] = nil
	} else {
		updates["remote_answer"] = answer
	}
	if err := s.db.WithContext(ctx).Model(&model.Question{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	q, err := gorm.G[model.Question](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	room, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", q.ExamRoomID).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	rep, err := gorm.G[model.Report](s.db).Where("id = ?", q.ReportID).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{
		"after": map[string]any{"question_id": q.ID, "answer": answer, "note": note},
	}))
	return connect.NewResponse(&zerxv1.SetLiveAnswerResponse{
		Question: toProtoQuestion(q, room.Name, rep.URL, rep.Title),
	}), nil
}

// SendLiveNav queues a navigation command (next / prev / jump) for the
// plugin, replacing any command not yet acknowledged. The session must be
// currently assisting (there is no point steering a page the operator isn't
// watching), and "jump" requires a positive target index.
func (s *LiveService) SendLiveNav(ctx context.Context, req *connect.Request[zerxv1.SendLiveNavRequest]) (*connect.Response[zerxv1.LiveSession], error) {
	id := req.Msg.GetSessionId()
	kind := req.Msg.GetKind()
	index := req.Msg.GetIndex()

	sess, err := gorm.G[model.LiveSession](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("live session not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if !sess.Assisting {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("live session is not assisting"))
	}
	if kind == "jump" && index <= 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("jump requires a positive index"))
	}

	newSeq := sess.NavSeq + 1
	if err := s.db.WithContext(ctx).Model(&model.LiveSession{}).Where("id = ?", id).Updates(map[string]any{
		"nav_seq":   newSeq,
		"nav_kind":  kind,
		"nav_index": index,
	}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	sess.NavSeq = newSeq
	sess.NavKind = kind
	sess.NavIndex = index

	audit.Record(ctx, auditJSON(map[string]any{
		"after": map[string]any{"id": sess.ID, "exam_room_id": sess.ExamRoomID, "nav_seq": newSeq, "nav_kind": kind, "nav_index": index},
	}))
	online := time.Since(sess.LastSeenAt) <= liveOnlineWindow
	return connect.NewResponse(toProtoLiveSession(sess, online)), nil
}

// sortQuestionsByIndex orders questions by their plugin-observed page index
// (unset indexes sort after set ones), then by id — done in Go rather than a
// raw SQL ORDER BY so it stays portable (unlike NULL ordering, whose default
// direction differs across sqlite/postgres/mysql).
func sortQuestionsByIndex(qs []model.Question) {
	sort.SliceStable(qs, func(i, j int) bool {
		a, b := qs[i], qs[j]
		if (a.Index == nil) != (b.Index == nil) {
			return a.Index != nil
		}
		if a.Index != nil && *a.Index != *b.Index {
			return *a.Index < *b.Index
		}
		return a.ID < b.ID
	})
}
