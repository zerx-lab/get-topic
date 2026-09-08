package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// QuestionService implements zerxv1connect.QuestionServiceHandler.
type QuestionService struct {
	db    *gorm.DB
	store storage.Storage
	media *media.Media
}

var _ zerxv1connect.QuestionServiceHandler = (*QuestionService)(nil)

// NewQuestionService constructs the question handler.
func NewQuestionService(db *gorm.DB, store storage.Storage, m *media.Media) *QuestionService {
	return &QuestionService{db: db, store: store, media: m}
}

// SubmitReport is called by the browser plugin (public, authorized by the
// exam room code). It stores the page report, its optional screenshot, and
// every extracted question. No audit record is written: there is no logged-in
// user to attribute it to. When session_token is set, the report is linked to
// that LiveSession (which must belong to the same exam room) and the
// session's current-report pointer / page info / heartbeat are refreshed.
func (s *QuestionService) SubmitReport(ctx context.Context, req *connect.Request[zerxv1.SubmitReportRequest]) (*connect.Response[zerxv1.SubmitReportResponse], error) {
	room, err := findExamRoomByCode(ctx, s.db, req.Msg.GetExamCode())
	if err != nil {
		return nil, err
	}

	var session *model.LiveSession
	if token := req.Msg.GetSessionToken(); token != "" {
		sess, err := gorm.G[model.LiveSession](s.db).Where("token = ?", token).First(ctx)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, connect.NewError(connect.CodePermissionDenied, errors.New("live session not found"))
			}
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if sess.ExamRoomID != room.ID {
			return nil, connect.NewError(connect.CodePermissionDenied, errors.New("live session belongs to a different exam room"))
		}
		session = &sess
	}

	analysis := req.Msg.GetAnalysis()
	screenshot := req.Msg.GetScreenshot()

	nav := analysis.GetNavigation()
	navJumpIndexes := "[]"
	if idxs := nav.GetJumpIndexes(); len(idxs) > 0 {
		b, err := json.Marshal(idxs)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, fmt.Errorf("marshal navigation jump indexes: %w", err))
		}
		navJumpIndexes = string(b)
	}

	rep := model.Report{
		ExamRoomID:     room.ID,
		URL:            req.Msg.GetUrl(),
		Title:          req.Msg.GetTitle(),
		IsQuizPage:     analysis.GetIsQuizPage(),
		Reason:         analysis.GetReason(),
		NavHasNext:     nav.GetHasNext(),
		NavHasPrev:     nav.GetHasPrev(),
		NavJumpIndexes: navJumpIndexes,
	}
	if session != nil {
		rep.SessionID = &session.ID
	}
	if analysis.Title != nil {
		title := analysis.GetTitle()
		rep.AnalysisTitle = &title
	}

	var (
		savedBlobKey string
		questions    []model.Question
	)

	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&rep).Error; err != nil {
			return err
		}

		if screenshot != nil {
			key := fmt.Sprintf("exam/%d/%d.jpg", room.ID, rep.ID)
			data := screenshot.GetData()
			// Save the blob before committing: on failure the transaction
			// rolls back and no orphaned model.File row is left behind.
			if err := s.store.Save(ctx, key, bytes.NewReader(data), int64(len(data)), screenshot.GetMimeType()); err != nil {
				return fmt.Errorf("save screenshot: %w", err)
			}
			savedBlobKey = key

			f := model.File{
				Name:        path.Base(key),
				Key:         key,
				Size:        int64(len(data)),
				ContentType: screenshot.GetMimeType(),
				Visibility:  model.VisibilityAuthenticated,
				UploadedBy:  0,
			}
			if err := tx.Create(&f).Error; err != nil {
				return err
			}

			if err := tx.Model(&model.Report{}).Where("id = ?", rep.ID).Updates(map[string]any{
				"screenshot_file_id":     f.ID,
				"screenshot_width":       int(screenshot.GetWidth()),
				"screenshot_height":      int(screenshot.GetHeight()),
				"screenshot_captured_at": screenshot.GetCapturedAt(),
			}).Error; err != nil {
				return err
			}
			rep.ScreenshotFileID = &f.ID
			rep.ScreenshotWidth = int(screenshot.GetWidth())
			rep.ScreenshotHeight = int(screenshot.GetHeight())
			rep.ScreenshotCapturedAt = screenshot.GetCapturedAt()
		}

		inputs := analysis.GetQuestions()
		questions = make([]model.Question, 0, len(inputs))
		for _, qi := range inputs {
			q := model.Question{
				ExamRoomID: room.ID,
				ReportID:   rep.ID,
				Type:       qi.GetType(),
				Stem:       qi.GetStem(),
			}
			if qi.Index != nil {
				idx := qi.GetIndex()
				q.Index = &idx
			}
			if qi.Score != nil {
				score := qi.GetScore()
				q.Score = &score
			}
			if qi.Answer != nil {
				answer := qi.GetAnswer()
				q.Answer = &answer
			}

			optJSON, err := marshalQuestionOptions(qi.GetOptions())
			if err != nil {
				return fmt.Errorf("marshal options: %w", err)
			}
			q.Options = optJSON

			extraJSON, err := marshalQuestionExtra(qi.GetExtra())
			if err != nil {
				return fmt.Errorf("marshal extra: %w", err)
			}
			q.Extra = extraJSON

			questions = append(questions, q)
		}
		if len(questions) > 0 {
			if err := tx.CreateInBatches(&questions, 100).Error; err != nil {
				return err
			}
		}

		if session != nil {
			if err := tx.Model(&model.LiveSession{}).Where("id = ?", session.ID).Updates(map[string]any{
				"current_report_id": rep.ID,
				"page_url":          req.Msg.GetUrl(),
				"page_title":        req.Msg.GetTitle(),
				"last_seen_at":      time.Now(),
			}).Error; err != nil {
				return err
			}
		}

		return nil
	})
	if txErr != nil {
		if savedBlobKey != "" {
			_ = s.store.Delete(ctx, savedBlobKey) // best-effort cleanup; the DB rolled back
		}
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	ids := make([]uint64, 0, len(questions))
	for _, q := range questions {
		ids = append(ids, q.ID)
	}

	return connect.NewResponse(&zerxv1.SubmitReportResponse{ReportId: rep.ID, QuestionIds: ids}), nil
}

func (s *QuestionService) ListQuestions(ctx context.Context, req *connect.Request[zerxv1.ListQuestionsRequest]) (*connect.Response[zerxv1.ListQuestionsResponse], error) {
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())

	apply := func() gorm.ChainInterface[model.Question] {
		q := gorm.G[model.Question](s.db).Where("1 = 1")
		if roomID := req.Msg.GetExamRoomId(); roomID > 0 {
			q = q.Where("exam_room_id = ?", roomID)
		}
		if t := req.Msg.GetType(); t != "" {
			q = q.Where("type = ?", t)
		}
		if kw := req.Msg.GetKeyword(); kw != "" {
			like := "%" + kw + "%"
			q = q.Where("(stem LIKE ? OR answer LIKE ?)", like, like)
		}
		return q
	}

	total, err := apply().Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	questions, err := apply().Order(questionListOrder(req.Msg.GetSort())).Limit(ps).Offset(offset).Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	rooms, reports, err := loadQuestionContext(ctx, s.db, questions)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := make([]*zerxv1.Question, 0, len(questions))
	for _, q := range questions {
		rep := reports[q.ReportID]
		room := rooms[q.ExamRoomID]
		out = append(out, toProtoQuestion(q, room.Name, rep.URL, rep.Title))
	}

	return connect.NewResponse(&zerxv1.ListQuestionsResponse{Questions: out, Total: total}), nil
}

// questionListOrder maps ListQuestionsRequest.sort to an ORDER BY clause.
// "index" sorts by the plugin-observed question number with unset numbers
// last; the NULL check is spelled out because NULL ordering differs across
// sqlite/postgres/mysql, and the column is passed as clause.Column so the
// reserved word "index" is quoted per dialect.
func questionListOrder(sort string) clause.OrderBy {
	if sort != "index" {
		return clause.OrderBy{Columns: []clause.OrderByColumn{{Column: clause.Column{Name: "id"}, Desc: true}}}
	}
	col := clause.Column{Name: "index"}
	return clause.OrderBy{Expression: clause.Expr{
		SQL:  "CASE WHEN ? IS NULL THEN 1 ELSE 0 END, ? ASC, ? ASC",
		Vars: []any{col, col, clause.Column{Name: "id"}},
	}}
}

// loadQuestionContext batches the exam_room / report lookups needed to
// denormalize a page of questions, avoiding one query per row.
func loadQuestionContext(ctx context.Context, db *gorm.DB, questions []model.Question) (map[uint64]model.ExamRoom, map[uint64]model.Report, error) {
	roomIDSet := make(map[uint64]struct{}, len(questions))
	reportIDSet := make(map[uint64]struct{}, len(questions))
	for _, q := range questions {
		roomIDSet[q.ExamRoomID] = struct{}{}
		reportIDSet[q.ReportID] = struct{}{}
	}

	rooms := make(map[uint64]model.ExamRoom, len(roomIDSet))
	if len(roomIDSet) > 0 {
		ids := make([]uint64, 0, len(roomIDSet))
		for id := range roomIDSet {
			ids = append(ids, id)
		}
		rs, err := gorm.G[model.ExamRoom](db).Where("id IN ?", ids).Find(ctx)
		if err != nil {
			return nil, nil, err
		}
		for _, r := range rs {
			rooms[r.ID] = r
		}
	}

	reports := make(map[uint64]model.Report, len(reportIDSet))
	if len(reportIDSet) > 0 {
		ids := make([]uint64, 0, len(reportIDSet))
		for id := range reportIDSet {
			ids = append(ids, id)
		}
		reps, err := gorm.G[model.Report](db).Where("id IN ?", ids).Find(ctx)
		if err != nil {
			return nil, nil, err
		}
		for _, r := range reps {
			reports[r.ID] = r
		}
	}

	return rooms, reports, nil
}

func (s *QuestionService) GetQuestion(ctx context.Context, req *connect.Request[zerxv1.GetQuestionRequest]) (*connect.Response[zerxv1.GetQuestionResponse], error) {
	id := req.Msg.GetId()
	q, err := gorm.G[model.Question](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("question not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	rep, err := gorm.G[model.Report](s.db).Where("id = ?", q.ReportID).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	room, err := gorm.G[model.ExamRoom](s.db).Where("id = ?", q.ExamRoomID).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	reportQuestionCount, err := gorm.G[model.Question](s.db).Where("report_id = ?", rep.ID).Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	roomQuestionCount, err := gorm.G[model.Question](s.db).Where("exam_room_id = ?", room.ID).Count(ctx, "id")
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

	return connect.NewResponse(&zerxv1.GetQuestionResponse{
		Question: toProtoQuestion(q, room.Name, rep.URL, rep.Title),
		Report:   toProtoReport(rep, screenshotFile, reportQuestionCount, s.media),
		ExamRoom: toProtoExamRoom(room, roomQuestionCount),
	}), nil
}

func (s *QuestionService) DeleteQuestion(ctx context.Context, req *connect.Request[zerxv1.DeleteQuestionRequest]) (*connect.Response[zerxv1.DeleteQuestionResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.Question](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("question not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	if _, err := gorm.G[model.Question](s.db).Where("id = ?", id).Delete(ctx); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "type": old.Type, "stem": old.Stem}}))
	return connect.NewResponse(&zerxv1.DeleteQuestionResponse{}), nil
}

// DeleteQuestions soft-deletes every question in ids in one statement. Ids
// that no longer exist are skipped rather than failing the batch; the
// response reports how many rows were actually deleted.
func (s *QuestionService) DeleteQuestions(ctx context.Context, req *connect.Request[zerxv1.DeleteQuestionsRequest]) (*connect.Response[zerxv1.DeleteQuestionsResponse], error) {
	ids := req.Msg.GetIds()
	deleted, err := gorm.G[model.Question](s.db).Where("id IN ?", ids).Delete(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"ids": ids, "deleted": deleted}))
	return connect.NewResponse(&zerxv1.DeleteQuestionsResponse{Deleted: int64(deleted)}), nil
}

// marshalQuestionOptions serializes plugin-submitted options into the stored
// JSON array shape ([{label,text}, ...]).
func marshalQuestionOptions(opts []*zerxv1.QuestionOption) (string, error) {
	rows := make([]questionOptionJSON, 0, len(opts))
	for _, o := range opts {
		rows = append(rows, questionOptionJSON{Label: o.GetLabel(), Text: o.GetText()})
	}
	b, err := json.Marshal(rows)
	if err != nil {
		return "", err
	}

	return string(b), nil
}

// marshalQuestionExtra protojson-serializes the plugin's free-form extra
// struct; an unset extra is stored as the empty object.
func marshalQuestionExtra(extra *structpb.Struct) (string, error) {
	if extra == nil {
		return "{}", nil
	}
	b, err := protojson.Marshal(extra)
	if err != nil {
		return "", err
	}

	return string(b), nil
}
