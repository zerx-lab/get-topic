package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"path"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/ai"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// QuestionService implements zerxv1connect.QuestionServiceHandler.
type QuestionService struct {
	db    *gorm.DB
	store storage.Storage
	media *media.Media
	ai    ai.Client
	param *param.Cache
}

var _ zerxv1connect.QuestionServiceHandler = (*QuestionService)(nil)

// NewQuestionService constructs the question handler. aiClient performs the
// page analysis; paramCache supplies the per-question price.
func NewQuestionService(db *gorm.DB, store storage.Storage, m *media.Media, aiClient ai.Client, paramCache *param.Cache) *QuestionService {
	return &QuestionService{db: db, store: store, media: m, ai: aiClient, param: paramCache}
}

// AnalyzePage is called by the browser plugin (login required; the exam room
// must belong to the caller). It runs the AI analysis on the page HTML and,
// when the page is a quiz with questions, stores the report / screenshot /
// questions and debits len(questions) x price from the caller's wallet in the
// same transaction. Non-quiz pages are returned without storing or charging.
// The caller must hold at least one question's worth of balance up front;
// the actual charge may push the balance negative.
func (s *QuestionService) AnalyzePage(ctx context.Context, req *connect.Request[zerxv1.AnalyzePageRequest]) (*connect.Response[zerxv1.AnalyzePageResponse], error) {
	userID, room, session, price, balance, err := s.prepareAnalysis(ctx, req.Msg.GetExamRoomId(), req.Msg.GetSessionToken())
	if err != nil {
		return nil, err
	}

	text, err := s.ai.Complete(ctx, ai.SystemPrompt, ai.UserMessage(req.Msg.GetUrl(), req.Msg.GetTitle(), req.Msg.GetHtml(), req.Msg.GetTruncated()))
	if err != nil {
		switch {
		case errors.Is(err, ai.ErrNotConfigured):
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("云端未配置 AI"))
		case ctx.Err() != nil:
			return nil, connect.NewError(connect.CodeCanceled, ctx.Err())
		default:
			slog.Warn("ai complete failed", "error", err, "user_id", userID, "exam_room_id", room.ID)
			return nil, connect.NewError(connect.CodeUnavailable, errors.New("AI 服务暂不可用"))
		}
	}
	analysis, err := ai.ParseAnalysis(text)
	if err != nil {
		slog.Warn("ai output unparsable", "error", err, "user_id", userID, "exam_room_id", room.ID)
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("模型输出无法解析"))
	}

	if !analysis.GetIsQuizPage() || len(analysis.GetQuestions()) == 0 {
		return connect.NewResponse(&zerxv1.AnalyzePageResponse{Analysis: analysis, BalanceCents: balance}), nil
	}

	rep, ids, charge, balanceAfter, err := s.storeAndCharge(ctx, userID, room, session, req.Msg.GetUrl(), req.Msg.GetTitle(), analysis, req.Msg.GetScreenshot(), nil, price)
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(&zerxv1.AnalyzePageResponse{
		Analysis:     analysis,
		ReportId:     rep.ID,
		QuestionIds:  ids,
		ChargedCents: charge,
		BalanceCents: balanceAfter,
	}), nil
}

// SubmitPage is called by the browser plugin when it extracted the page
// locally with a learned PageTemplate (login required; the exam room must
// belong to the caller). It skips the AI and stores / charges exactly like
// AnalyzePage; the template must belong to the page's host and gets its hit
// counter bumped.
func (s *QuestionService) SubmitPage(ctx context.Context, req *connect.Request[zerxv1.SubmitPageRequest]) (*connect.Response[zerxv1.SubmitPageResponse], error) {
	userID, room, session, price, _, err := s.prepareAnalysis(ctx, req.Msg.GetExamRoomId(), req.Msg.GetSessionToken())
	if err != nil {
		return nil, err
	}

	analysis := req.Msg.GetAnalysis()
	if !analysis.GetIsQuizPage() || len(analysis.GetQuestions()) == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("analysis 没有题目"))
	}
	for i, q := range analysis.GetQuestions() {
		if q.Index == nil {
			idx := int32(i + 1) //nolint:gosec // bounded by the max_items validation
			q.Index = &idx
		}
	}
	if analysis.Navigation == nil {
		analysis.Navigation = &zerxv1.PageNavigation{Jumps: []*zerxv1.NavigationJump{}}
	}

	tpl, err := gorm.G[model.PageTemplate](s.db).Where("id = ?", req.Msg.GetTemplateId()).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("模板不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if tpl.Host != hostOf(req.Msg.GetUrl()) {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("模板与页面站点不符"))
	}

	rep, ids, charge, balanceAfter, err := s.storeAndCharge(ctx, userID, room, session, req.Msg.GetUrl(), req.Msg.GetTitle(), analysis, req.Msg.GetScreenshot(), &tpl.ID, price)
	if err != nil {
		return nil, err
	}
	if err := s.db.WithContext(context.WithoutCancel(ctx)).Model(&model.PageTemplate{}).Where("id = ?", tpl.ID).Updates(map[string]any{
		"hits":        gorm.Expr("hits + 1"),
		"last_hit_at": time.Now(),
	}).Error; err != nil {
		slog.Warn("page template hit update failed", "error", err, "template_id", tpl.ID)
	}

	return connect.NewResponse(&zerxv1.SubmitPageResponse{
		ReportId:     rep.ID,
		QuestionIds:  ids,
		ChargedCents: charge,
		BalanceCents: balanceAfter,
	}), nil
}

// hostOf returns the lower-cased hostname of a page URL ("" when unparsable),
// matching the plugin's location.hostname.
func hostOf(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}

	return strings.ToLower(u.Hostname())
}

// prepareAnalysis runs the checks shared by AnalyzePage and SubmitPage:
// caller identity, exam room ownership / enabled state, the up-front balance
// gate (at least one question's worth) and the optional live session, which
// must belong to the same exam room.
func (s *QuestionService) prepareAnalysis(ctx context.Context, examRoomID uint64, sessionToken string) (userID uint64, room model.ExamRoom, session *model.LiveSession, price, balance int64, err error) {
	userID, _, err = caller(ctx)
	if err != nil {
		return 0, room, nil, 0, 0, err
	}
	room, err = requireEnabledRoom(ctx, s.db, examRoomID)
	if err != nil {
		return 0, room, nil, 0, 0, err
	}

	price = questionPriceCents(s.param)
	balance, err = balanceOf(s.db.WithContext(ctx), userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, room, nil, 0, 0, connect.NewError(connect.CodeUnauthenticated, errors.New("user not found"))
		}
		return 0, room, nil, 0, 0, connect.NewError(connect.CodeInternal, err)
	}
	if price > 0 && balance < price {
		return 0, room, nil, 0, 0, connect.NewError(connect.CodeResourceExhausted, errors.New("余额不足"))
	}

	if sessionToken != "" {
		sess, err := gorm.G[model.LiveSession](s.db).Where("token = ?", sessionToken).First(ctx)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return 0, room, nil, 0, 0, connect.NewError(connect.CodePermissionDenied, errors.New("live session not found"))
			}
			return 0, room, nil, 0, 0, connect.NewError(connect.CodeInternal, err)
		}
		if sess.ExamRoomID != room.ID {
			return 0, room, nil, 0, 0, connect.NewError(connect.CodePermissionDenied, errors.New("live session belongs to a different exam room"))
		}
		session = &sess
	}

	return userID, room, session, price, balance, nil
}

// storeAndCharge persists the analysed page and debits len(questions) x price
// from the caller's wallet in one transaction. The result exists and costs
// money regardless of whether the plugin is still listening, so the work runs
// under context.WithoutCancel. templateID marks a template-extracted page
// (nil = AI).
func (s *QuestionService) storeAndCharge(ctx context.Context, userID uint64, room model.ExamRoom, session *model.LiveSession, pageURL, title string, analysis *zerxv1.PageAnalysis, screenshot *zerxv1.ScreenshotInput, templateID *uint64, price int64) (rep model.Report, questionIDs []uint64, charge, balanceAfter int64, err error) {
	pctx := context.WithoutCancel(ctx)
	var (
		questions    []model.Question
		savedBlobKey string
	)
	txErr := s.db.WithContext(pctx).Transaction(func(tx *gorm.DB) error {
		var err error
		rep, questions, savedBlobKey, err = s.storeReport(pctx, tx, room, session, pageURL, title, analysis, screenshot, templateID)
		if err != nil {
			return err
		}
		charge = int64(len(questions)) * price
		note := fmt.Sprintf("%d 题 × %d 分", len(questions), price)
		entry, err := credit(tx, model.BalanceTransaction{
			UserID:      userID,
			AmountCents: -charge,
			Kind:        model.TxKindAnalysis,
			RefID:       rep.ID,
			Note:        note,
		})
		balanceAfter = entry.BalanceAfter

		return err
	})
	if txErr != nil {
		if savedBlobKey != "" {
			_ = s.store.Delete(pctx, savedBlobKey) // best-effort cleanup; the DB rolled back
		}
		return rep, nil, 0, 0, connect.NewError(connect.CodeInternal, txErr)
	}

	questionIDs = make([]uint64, 0, len(questions))
	for _, q := range questions {
		questionIDs = append(questionIDs, q.ID)
	}
	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"report_id": rep.ID, "exam_room_id": room.ID, "question_count": len(questions), "charged_cents": charge, "template_id": templateID,
	}}))

	return rep, questionIDs, charge, balanceAfter, nil
}

// storeReport persists one analysed page inside the caller's transaction tx:
// the report row, its optional screenshot (blob saved before commit; the key
// is returned so the caller can delete it on rollback), every question, and
// the live session pointer when session is set. Plugin-local DOM refs
// (questions[].ref / options[].ref / navigation refs) are never stored; the
// navigation is reduced to NavigationInput-shaped columns.
func (s *QuestionService) storeReport(ctx context.Context, tx *gorm.DB, room model.ExamRoom, session *model.LiveSession, pageURL, title string, analysis *zerxv1.PageAnalysis, screenshot *zerxv1.ScreenshotInput, templateID *uint64) (rep model.Report, questions []model.Question, savedBlobKey string, err error) {
	nav := analysis.GetNavigation()
	navJumpIndexes := "[]"
	if jumps := nav.GetJumps(); len(jumps) > 0 {
		idxs := make([]int32, 0, len(jumps))
		for _, j := range jumps {
			idxs = append(idxs, j.GetIndex())
		}
		b, err := json.Marshal(idxs)
		if err != nil {
			return rep, nil, "", fmt.Errorf("marshal navigation jump indexes: %w", err)
		}
		navJumpIndexes = string(b)
	}

	rep = model.Report{
		ExamRoomID:     room.ID,
		URL:            pageURL,
		Title:          title,
		IsQuizPage:     analysis.GetIsQuizPage(),
		Reason:         analysis.GetReason(),
		NavHasNext:     nav != nil && nav.Next != nil,
		NavHasPrev:     nav != nil && nav.Prev != nil,
		NavJumpIndexes: navJumpIndexes,
		TemplateID:     templateID,
	}
	if session != nil {
		rep.SessionID = &session.ID
	}
	if analysis.Title != nil {
		t := analysis.GetTitle()
		rep.AnalysisTitle = &t
	}
	if err := tx.Create(&rep).Error; err != nil {
		return rep, nil, "", err
	}

	if screenshot != nil {
		key := fmt.Sprintf("exam/%d/%d.jpg", room.ID, rep.ID)
		data := screenshot.GetData()
		// Save the blob before committing: on failure the transaction
		// rolls back and no orphaned model.File row is left behind.
		if err := s.store.Save(ctx, key, bytes.NewReader(data), int64(len(data)), screenshot.GetMimeType()); err != nil {
			return rep, nil, "", fmt.Errorf("save screenshot: %w", err)
		}
		savedBlobKey = key

		f := model.File{
			Name:        path.Base(key),
			Key:         key,
			Size:        int64(len(data)),
			ContentType: screenshot.GetMimeType(),
			Visibility:  model.VisibilityAuthenticated,
			UploadedBy:  room.OwnerID,
		}
		if err := tx.Create(&f).Error; err != nil {
			return rep, nil, savedBlobKey, err
		}

		if err := tx.Model(&model.Report{}).Where("id = ?", rep.ID).Updates(map[string]any{
			"screenshot_file_id":     f.ID,
			"screenshot_width":       int(screenshot.GetWidth()),
			"screenshot_height":      int(screenshot.GetHeight()),
			"screenshot_captured_at": screenshot.GetCapturedAt(),
		}).Error; err != nil {
			return rep, nil, savedBlobKey, err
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
			return rep, nil, savedBlobKey, fmt.Errorf("marshal options: %w", err)
		}
		q.Options = optJSON

		extraJSON, err := marshalQuestionExtra(qi.GetExtra())
		if err != nil {
			return rep, nil, savedBlobKey, fmt.Errorf("marshal extra: %w", err)
		}
		q.Extra = extraJSON

		questions = append(questions, q)
	}
	if len(questions) > 0 {
		if err := tx.CreateInBatches(&questions, 100).Error; err != nil {
			return rep, nil, savedBlobKey, err
		}
	}

	if session != nil {
		if err := tx.Model(&model.LiveSession{}).Where("id = ?", session.ID).Updates(map[string]any{
			"current_report_id": rep.ID,
			"page_url":          pageURL,
			"page_title":        title,
			"last_seen_at":      time.Now(),
		}).Error; err != nil {
			return rep, nil, savedBlobKey, err
		}
	}

	return rep, questions, savedBlobKey, nil
}

func (s *QuestionService) ListQuestions(ctx context.Context, req *connect.Request[zerxv1.ListQuestionsRequest]) (*connect.Response[zerxv1.ListQuestionsResponse], error) {
	userID, admin, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())
	roomID := req.Msg.GetExamRoomId()
	trash := admin && req.Msg.GetDeleted()
	// The trash may be filtered by a room that is itself soft-deleted, so the
	// live-room ownership check only applies outside it (admins see all).
	if roomID > 0 && !trash {
		if _, err := loadOwnedRoom(ctx, s.db, roomID); err != nil {
			return nil, err
		}
	}

	apply := func() gorm.ChainInterface[model.Question] {
		q := gorm.G[model.Question](s.db).Where("1 = 1")
		if trash {
			q = q.Scopes(unscoped).Where("deleted_at IS NOT NULL")
		}
		switch {
		case roomID > 0:
			q = q.Where("exam_room_id = ?", roomID)
		case !admin:
			q = q.Where("exam_room_id IN (?)", ownedRoomIDs(s.db, userID))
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
// denormalize a page of questions, avoiding one query per row. Lookups are
// unscoped so questions listed from the trash still resolve their (also
// soft-deleted) room and report.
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
		rs, err := gorm.G[model.ExamRoom](db).Scopes(unscoped).Where("id IN ?", ids).Find(ctx)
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
		reps, err := gorm.G[model.Report](db).Scopes(unscoped).Where("id IN ?", ids).Find(ctx)
		if err != nil {
			return nil, nil, err
		}
		for _, r := range reps {
			reports[r.ID] = r
		}
	}

	return rooms, reports, nil
}

// loadOwnedQuestion reads a question whose exam room the caller may access;
// a foreign question is reported as NotFound like a missing one.
func (s *QuestionService) loadOwnedQuestion(ctx context.Context, id uint64) (model.Question, model.ExamRoom, error) {
	q, err := gorm.G[model.Question](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return model.Question{}, model.ExamRoom{}, connect.NewError(connect.CodeNotFound, errors.New("question not found"))
		}
		return model.Question{}, model.ExamRoom{}, connect.NewError(connect.CodeInternal, err)
	}
	room, err := loadOwnedRoom(ctx, s.db, q.ExamRoomID)
	if err != nil {
		if connect.CodeOf(err) == connect.CodeNotFound {
			return model.Question{}, model.ExamRoom{}, connect.NewError(connect.CodeNotFound, errors.New("question not found"))
		}
		return model.Question{}, model.ExamRoom{}, err
	}

	return q, room, nil
}

func (s *QuestionService) GetQuestion(ctx context.Context, req *connect.Request[zerxv1.GetQuestionRequest]) (*connect.Response[zerxv1.GetQuestionResponse], error) {
	q, room, err := s.loadOwnedQuestion(ctx, req.Msg.GetId())
	if err != nil {
		return nil, err
	}

	rep, err := gorm.G[model.Report](s.db).Where("id = ?", q.ReportID).First(ctx)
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
	old, _, err := s.loadOwnedQuestion(ctx, id)
	if err != nil {
		return nil, err
	}

	if _, err := gorm.G[model.Question](s.db).Where("id = ?", id).Delete(ctx); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "type": old.Type, "stem": old.Stem}}))
	return connect.NewResponse(&zerxv1.DeleteQuestionResponse{}), nil
}

// DeleteQuestions soft-deletes every question in ids the caller may see in
// one statement. Ids that no longer exist (or belong to another user's room)
// are skipped rather than failing the batch; the response reports how many
// rows were actually deleted.
func (s *QuestionService) DeleteQuestions(ctx context.Context, req *connect.Request[zerxv1.DeleteQuestionsRequest]) (*connect.Response[zerxv1.DeleteQuestionsResponse], error) {
	userID, admin, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	ids := req.Msg.GetIds()
	q := gorm.G[model.Question](s.db).Where("id IN ?", ids)
	if !admin {
		q = q.Where("exam_room_id IN (?)", ownedRoomIDs(s.db, userID))
	}
	deleted, err := q.Delete(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"ids": ids, "deleted": deleted}))
	return connect.NewResponse(&zerxv1.DeleteQuestionsResponse{Deleted: int64(deleted)}), nil
}

// PurgeQuestions hard-deletes every question in ids, live or already
// soft-deleted. Unknown ids are skipped; the response reports how many rows
// were removed. Authorization is Casbin (admin only).
func (s *QuestionService) PurgeQuestions(ctx context.Context, req *connect.Request[zerxv1.PurgeQuestionsRequest]) (*connect.Response[zerxv1.PurgeQuestionsResponse], error) {
	ids := req.Msg.GetIds()
	purged, err := gorm.G[model.Question](s.db).Scopes(unscoped).Where("id IN ?", ids).Delete(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"ids": ids, "purged": purged}))
	return connect.NewResponse(&zerxv1.PurgeQuestionsResponse{Purged: int64(purged)}), nil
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
