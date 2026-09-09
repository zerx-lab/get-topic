package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/ai"
	"github.com/zerx-lab/get-topic/internal/model"
)

func TestAnalyzePageRoundTrip(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{
		Name: "Room A", Description: "d", Status: true,
	}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	env.ai.text = `{"isQuizPage": true, "reason": "looks like a quiz", "title": "Midterm", "questions": [
		{"index": 1, "type": "single", "stem": "What is 2+2?", "options": [{"label": "A", "text": "3", "ref": "11"}, {"label": "B", "text": "4"}],
		 "score": 2.5, "answer": "B", "extra": {"title": "Quiz 1", "difficulty": 3, "verified": true, "note": null, "tags": ["algebra", "basic"]}},
		{"type": "short", "stem": "Explain something", "ref": "42"}
	], "navigation": {"next": "7", "prev": null, "jumps": [{"index": 2, "ref": "9"}]}}`
	req := analyzeReq(room.Msg.GetId(), "")
	req.Screenshot = &zerxv1.ScreenshotInput{
		Data: []byte("fake-jpeg-bytes"), MimeType: "image/jpeg", Width: 800, Height: 600, CapturedAt: "2024-01-01T00:00:00Z",
	}

	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	if resp.Msg.GetReportId() == 0 {
		t.Fatalf("expected non-zero report id")
	}
	if len(resp.Msg.GetQuestionIds()) != 2 {
		t.Fatalf("expected 2 question ids, got %d", len(resp.Msg.GetQuestionIds()))
	}
	// The analysis echoes plugin-local refs back to the caller ...
	a := resp.Msg.GetAnalysis()
	if a.GetQuestions()[0].GetOptions()[0].GetRef() != "11" || a.GetQuestions()[1].GetRef() != "42" || a.GetNavigation().GetNext() != "7" {
		t.Fatalf("analysis refs not echoed: %+v", a)
	}
	// ... and the second question got its page-order index back-filled.
	if a.GetQuestions()[1].GetIndex() != 2 {
		t.Fatalf("q2 index = %v, want 2", a.GetQuestions()[1].Index)
	}

	// --- question 1: every optional field set ---
	q1Resp, err := env.question.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: resp.Msg.GetQuestionIds()[0]}))
	if err != nil {
		t.Fatalf("GetQuestion(q1): %v", err)
	}
	q1 := q1Resp.Msg.GetQuestion()
	if q1.Index == nil || q1.GetIndex() != 1 {
		t.Fatalf("q1 index = %v, want 1", q1.Index)
	}
	if q1.Score == nil || q1.GetScore() != 2.5 {
		t.Fatalf("q1 score = %v, want 2.5", q1.Score)
	}
	if q1.Answer == nil || q1.GetAnswer() != "B" {
		t.Fatalf("q1 answer = %v, want B", q1.Answer)
	}
	if got := q1.GetOptions(); len(got) != 2 || got[0].GetLabel() != "A" || got[0].GetText() != "3" ||
		got[1].GetLabel() != "B" || got[1].GetText() != "4" {
		t.Fatalf("q1 options = %+v, want [{A 3} {B 4}]", got)
	}
	xf := q1.GetExtra().GetFields()
	if xf["title"].GetStringValue() != "Quiz 1" {
		t.Fatalf("extra.title = %v, want Quiz 1", xf["title"])
	}
	if xf["difficulty"].GetNumberValue() != 3 {
		t.Fatalf("extra.difficulty = %v, want 3", xf["difficulty"])
	}
	if !xf["verified"].GetBoolValue() {
		t.Fatalf("extra.verified = %v, want true", xf["verified"])
	}
	if _, isNull := xf["note"].GetKind().(*structpb.Value_NullValue); !isNull {
		t.Fatalf("extra.note kind = %T, want null", xf["note"].GetKind())
	}
	tags := xf["tags"].GetListValue().GetValues()
	if len(tags) != 2 || tags[0].GetStringValue() != "algebra" || tags[1].GetStringValue() != "basic" {
		t.Fatalf("extra.tags = %+v, want [algebra basic]", tags)
	}

	rep1 := q1Resp.Msg.GetReport()
	if rep1.GetUrl() != req.GetUrl() || rep1.GetTitle() != req.GetTitle() {
		t.Fatalf("report url/title = %q/%q, want %q/%q", rep1.GetUrl(), rep1.GetTitle(), req.GetUrl(), req.GetTitle())
	}
	if !rep1.GetIsQuizPage() || rep1.GetReason() != "looks like a quiz" {
		t.Fatalf("report is_quiz_page/reason = %v/%q", rep1.GetIsQuizPage(), rep1.GetReason())
	}
	if rep1.AnalysisTitle == nil || rep1.GetAnalysisTitle() != "Midterm" {
		t.Fatalf("report analysis_title = %v, want Midterm", rep1.AnalysisTitle)
	}
	if nav := rep1.GetNavigation(); !nav.GetHasNext() || nav.GetHasPrev() || len(nav.GetJumpIndexes()) != 1 || nav.GetJumpIndexes()[0] != 2 {
		t.Fatalf("report navigation = %+v, want has_next only and jump [2]", nav)
	}
	shot := rep1.GetScreenshot()
	if shot == nil || shot.GetUrl() == "" {
		t.Fatalf("report screenshot = %+v, want non-empty url", shot)
	}
	if shot.GetWidth() != 800 || shot.GetHeight() != 600 || shot.GetCapturedAt() != "2024-01-01T00:00:00Z" {
		t.Fatalf("report screenshot dims = %dx%d @ %s, want 800x600 @ 2024-01-01T00:00:00Z",
			shot.GetWidth(), shot.GetHeight(), shot.GetCapturedAt())
	}

	// --- question 2: index back-filled, other optional fields unset ---
	q2Resp, err := env.question.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: resp.Msg.GetQuestionIds()[1]}))
	if err != nil {
		t.Fatalf("GetQuestion(q2): %v", err)
	}
	q2 := q2Resp.Msg.GetQuestion()
	if q2.GetIndex() != 2 || q2.Score != nil || q2.Answer != nil || len(q2.GetOptions()) != 0 {
		t.Fatalf("q2 = %+v, want index=2 and unset score/answer/options", q2)
	}

	// --- ListQuestions: total + denormalized context ---
	listResp, err := env.question.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 2 {
		t.Fatalf("ListQuestions total = %d, want 2", listResp.Msg.GetTotal())
	}
	for _, q := range listResp.Msg.GetQuestions() {
		if q.GetExamRoomName() != "Room A" || q.GetPageUrl() != req.GetUrl() {
			t.Fatalf("question context = %q/%q", q.GetExamRoomName(), q.GetPageUrl())
		}
	}
	ids := resp.Msg.GetQuestionIds()
	if got := listResp.Msg.GetQuestions(); got[0].GetId() != ids[1] || got[1].GetId() != ids[0] {
		t.Fatalf("default order ids = [%d %d], want newest first [%d %d]", got[0].GetId(), got[1].GetId(), ids[1], ids[0])
	}
	byIndex, err := env.question.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId(), Sort: "index"}))
	if err != nil {
		t.Fatalf("ListQuestions(sort=index): %v", err)
	}
	if got := byIndex.Msg.GetQuestions(); len(got) != 2 || got[0].GetId() != ids[0] || got[1].GetId() != ids[1] {
		t.Fatalf("index order = %+v, want [%d %d]", got, ids[0], ids[1])
	}

	// --- ListExamRooms: per-room question_count comes from a raw GROUP BY ---
	rooms, err := env.rooms.ListExamRooms(ctx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms: %v", err)
	}
	if got := rooms.Msg.GetExamRooms(); len(got) != 1 || got[0].GetQuestionCount() != 2 {
		t.Fatalf("ListExamRooms question_count = %+v, want one room with 2", got)
	}
}

func TestAnalyzePageChargesPerQuestion(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 100)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	env.ai.text = `{"isQuizPage": true, "questions": [{"stem": "a"}, {"stem": "b"}]}`

	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	if resp.Msg.GetChargedCents() != 20 || resp.Msg.GetBalanceCents() != 80 {
		t.Fatalf("charged/balance = %d/%d, want 20/80", resp.Msg.GetChargedCents(), resp.Msg.GetBalanceCents())
	}
	if got := balance(t, env.db, uid); got != 80 {
		t.Fatalf("stored balance = %d, want 80", got)
	}
	ledger, err := gorm.G[model.BalanceTransaction](env.db).Where("user_id = ?", uid).Find(context.Background())
	if err != nil {
		t.Fatalf("ledger: %v", err)
	}
	if len(ledger) != 1 || ledger[0].AmountCents != -20 || ledger[0].BalanceAfter != 80 || ledger[0].Kind != model.TxKindAnalysis || ledger[0].RefID != resp.Msg.GetReportId() {
		t.Fatalf("ledger = %+v, want one analysis entry of -20 -> 80 for report %d", ledger, resp.Msg.GetReportId())
	}

	wallet, err := env.billing.GetMyWallet(ctx, connect.NewRequest(&zerxv1.GetMyWalletRequest{}))
	if err != nil {
		t.Fatalf("GetMyWallet: %v", err)
	}
	if wallet.Msg.GetBalanceCents() != 80 || wallet.Msg.GetQuestionPriceCents() != 10 {
		t.Fatalf("wallet = %+v, want 80 / price 10", wallet.Msg)
	}
	mine, err := env.billing.ListMyTransactions(ctx, connect.NewRequest(&zerxv1.ListMyTransactionsRequest{}))
	if err != nil {
		t.Fatalf("ListMyTransactions: %v", err)
	}
	if mine.Msg.GetTotal() != 1 || mine.Msg.GetTransactions()[0].GetAmountCents() != -20 {
		t.Fatalf("ListMyTransactions = %+v", mine.Msg)
	}
}

func TestAnalyzePageRejectsInsufficientBalance(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 5)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	_, err = env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("AnalyzePage with 5 cents = %v, want ResourceExhausted", err)
	}
	if env.ai.calls != 0 {
		t.Fatalf("AI called %d times, want 0", env.ai.calls)
	}
	if got := balance(t, env.db, uid); got != 5 {
		t.Fatalf("balance = %d, want untouched 5", got)
	}
}

func TestAnalyzePageNonQuizNotCharged(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 100)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	env.ai.text = `{"isQuizPage": false, "reason": "商品页", "questions": []}`

	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	if resp.Msg.GetReportId() != 0 || resp.Msg.GetChargedCents() != 0 || resp.Msg.GetBalanceCents() != 100 || resp.Msg.GetAnalysis().GetIsQuizPage() {
		t.Fatalf("non-quiz response = %+v, want report_id=0 charged=0 balance=100", resp.Msg)
	}
	n, err := gorm.G[model.Report](env.db).Where("exam_room_id = ?", room.Msg.GetId()).Count(context.Background(), "id")
	if err != nil || n != 0 {
		t.Fatalf("reports stored = %d (%v), want 0", n, err)
	}
	if got := balance(t, env.db, uid); got != 100 {
		t.Fatalf("balance = %d, want 100", got)
	}
}

func TestAnalyzePageAllowsNegativeBalance(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 10)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	env.ai.text = `{"isQuizPage": true, "questions": [{"stem": "a"}, {"stem": "b"}, {"stem": "c"}]}`

	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	if resp.Msg.GetChargedCents() != 30 || resp.Msg.GetBalanceCents() != -20 {
		t.Fatalf("charged/balance = %d/%d, want 30/-20", resp.Msg.GetChargedCents(), resp.Msg.GetBalanceCents())
	}
	// Now below the price: the next analysis is refused before calling the model.
	calls := env.ai.calls
	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), ""))); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("second AnalyzePage = %v, want ResourceExhausted", err)
	}
	if env.ai.calls != calls {
		t.Fatalf("AI called again with negative balance")
	}
}

func TestAnalyzePageMapsAIErrors(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	req := analyzeReq(room.Msg.GetId(), "")

	env.ai.err = ai.ErrNotConfigured
	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("unconfigured AI = %v, want FailedPrecondition", err)
	}
	env.ai.err = errors.New("boom")
	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("upstream failure = %v, want Unavailable", err)
	}
	env.ai.err = nil
	env.ai.text = "not json"
	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(req)); connect.CodeOf(err) != connect.CodeUnavailable {
		t.Fatalf("unparsable output = %v, want Unavailable", err)
	}
}

func TestAnalyzePageRejectsUnknownOrDisabledRoom(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)

	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(424242, ""))); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unknown room error = %v, want CodeNotFound", err)
	}

	disabled, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Disabled", Status: false}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	if _, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(disabled.Msg.GetId(), ""))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("disabled room error = %v, want CodeFailedPrecondition", err)
	}
	if env.ai.calls != 0 {
		t.Fatalf("AI called %d times, want 0", env.ai.calls)
	}
}

func TestExamRoomsScopedToOwner(t *testing.T) {
	env := newExamTestEnv(t)
	ctxA, idA := userCtx(t, env.db, "a@b.com", model.RoleUser)
	ctxB, idB := userCtx(t, env.db, "b@b.com", model.RoleUser)
	ctxAdmin, _ := userCtx(t, env.db, "admin@b.com", model.RoleAdmin)

	roomA, err := env.rooms.CreateExamRoom(ctxA, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "A's", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom(A): %v", err)
	}
	roomB, err := env.rooms.CreateExamRoom(ctxB, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "B's", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom(B): %v", err)
	}
	if _, err := env.question.AnalyzePage(ctxA, connect.NewRequest(analyzeReq(roomA.Msg.GetId(), ""))); err != nil {
		t.Fatalf("AnalyzePage(A): %v", err)
	}

	listB, err := env.rooms.ListExamRooms(ctxB, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms(B): %v", err)
	}
	if got := listB.Msg.GetExamRooms(); len(got) != 1 || got[0].GetId() != roomB.Msg.GetId() {
		t.Fatalf("B sees rooms %+v, want only its own", got)
	}
	listAdmin, err := env.rooms.ListExamRooms(ctxAdmin, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms(admin): %v", err)
	}
	if listAdmin.Msg.GetTotal() != 2 {
		t.Fatalf("admin sees %d rooms, want 2", listAdmin.Msg.GetTotal())
	}
	for _, r := range listAdmin.Msg.GetExamRooms() {
		if r.GetOwnerName() == "" {
			t.Fatalf("admin list room %d has empty owner_name", r.GetId())
		}
	}
	// Admin can narrow to one owner; the filter is ignored for non-admins.
	filtered, err := env.rooms.ListExamRooms(ctxAdmin, connect.NewRequest(&zerxv1.ListExamRoomsRequest{OwnerId: idB}))
	if err != nil {
		t.Fatalf("ListExamRooms(admin, owner B): %v", err)
	}
	if got := filtered.Msg.GetExamRooms(); len(got) != 1 || got[0].GetId() != roomB.Msg.GetId() {
		t.Fatalf("admin owner filter got %+v, want only B's room", got)
	}
	ignored, err := env.rooms.ListExamRooms(ctxB, connect.NewRequest(&zerxv1.ListExamRoomsRequest{OwnerId: idA}))
	if err != nil {
		t.Fatalf("ListExamRooms(B, owner A): %v", err)
	}
	if got := ignored.Msg.GetExamRooms(); len(got) != 1 || got[0].GetId() != roomB.Msg.GetId() {
		t.Fatalf("B with owner filter got %+v, want only its own room", got)
	}

	// Row-level operations on A's room from B fail as NotFound.
	if _, err := env.rooms.UpdateExamRoom(ctxB, connect.NewRequest(&zerxv1.UpdateExamRoomRequest{Id: roomA.Msg.GetId(), Name: "x", Status: true})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("B UpdateExamRoom(A) = %v, want NotFound", err)
	}
	if _, err := env.rooms.DeleteExamRoom(ctxB, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: roomA.Msg.GetId()})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("B DeleteExamRoom(A) = %v, want NotFound", err)
	}
	if _, err := env.question.AnalyzePage(ctxB, connect.NewRequest(analyzeReq(roomA.Msg.GetId(), ""))); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("B AnalyzePage(A) = %v, want NotFound", err)
	}
	if _, err := env.question.ListQuestions(ctxB, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: roomA.Msg.GetId()})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("B ListQuestions(A) = %v, want NotFound", err)
	}
	allB, err := env.question.ListQuestions(ctxB, connect.NewRequest(&zerxv1.ListQuestionsRequest{}))
	if err != nil || allB.Msg.GetTotal() != 0 {
		t.Fatalf("B ListQuestions(all) = %v total %d, want 0", err, allB.Msg.GetTotal())
	}
	allAdmin, err := env.question.ListQuestions(ctxAdmin, connect.NewRequest(&zerxv1.ListQuestionsRequest{}))
	if err != nil || allAdmin.Msg.GetTotal() != 1 {
		t.Fatalf("admin ListQuestions(all) = %v total %d, want 1", err, allAdmin.Msg.GetTotal())
	}
	qid := allAdmin.Msg.GetQuestions()[0].GetId()
	if _, err := env.question.GetQuestion(ctxB, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: qid})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("B GetQuestion(A's) = %v, want NotFound", err)
	}
	del, err := env.question.DeleteQuestions(ctxB, connect.NewRequest(&zerxv1.DeleteQuestionsRequest{Ids: []uint64{qid}}))
	if err != nil || del.Msg.GetDeleted() != 0 {
		t.Fatalf("B DeleteQuestions(A's) = %v deleted %d, want 0", err, del.Msg.GetDeleted())
	}
	if _, err := env.question.GetQuestion(ctxAdmin, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: qid})); err != nil {
		t.Fatalf("admin GetQuestion(A's): %v", err)
	}
}

func TestDeleteExamRoomCascades(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Cascade Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	questionID := resp.Msg.GetQuestionIds()[0]

	if _, err := env.rooms.DeleteExamRoom(ctx, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: room.Msg.GetId()})); err != nil {
		t.Fatalf("DeleteExamRoom: %v", err)
	}

	listResp, err := env.question.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 0 {
		t.Fatalf("ListQuestions total after delete = %d, want 0", listResp.Msg.GetTotal())
	}

	if _, err := env.question.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: questionID})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetQuestion after cascade delete error = %v, want CodeNotFound", err)
	}
}

// TestDeleteExamRoomIsSoftAndOnlyAdminSeesTrash: a user delete keeps the room,
// its questions and the screenshot blob recoverable; the room shows up only in
// the admin trash listing (users never see it), and PurgeExamRoom removes rows
// and blob for good.
func TestDeleteExamRoomIsSoftAndOnlyAdminSeesTrash(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)
	adminCtx, _ := userCtx(t, env.db, "root@b.com", model.RoleAdmin)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Blob Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	roomID := room.Msg.GetId()
	req := analyzeReq(roomID, "")
	req.Screenshot = &zerxv1.ScreenshotInput{Data: []byte("fake-jpeg-bytes"), MimeType: "image/jpeg", Width: 8, Height: 6}
	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	key := fmt.Sprintf("exam/%d/%d.jpg", roomID, resp.Msg.GetReportId())
	questionID := resp.Msg.GetQuestionIds()[0]

	if _, err := env.rooms.DeleteExamRoom(ctx, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: roomID})); err != nil {
		t.Fatalf("DeleteExamRoom: %v", err)
	}

	// Soft: rows and blob survive.
	if _, _, err := env.store.Open(ctx, key); err != nil {
		t.Fatalf("screenshot blob removed by a soft delete: %v", err)
	}
	if n := countUnscoped(t, env.db, &model.Question{}, "id = ? AND deleted_at IS NOT NULL", questionID); n != 1 {
		t.Fatalf("soft-deleted question rows = %d, want 1", n)
	}

	// Users cannot list the trash even if they ask for it.
	userTrash, err := env.rooms.ListExamRooms(ctx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{Deleted: true}))
	if err != nil {
		t.Fatalf("ListExamRooms(user, deleted): %v", err)
	}
	if userTrash.Msg.GetTotal() != 0 {
		t.Fatalf("user trash total = %d, want 0", userTrash.Msg.GetTotal())
	}

	// Admin trash lists the room with its deletion time and full question count.
	adminTrash, err := env.rooms.ListExamRooms(adminCtx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{Deleted: true}))
	if err != nil {
		t.Fatalf("ListExamRooms(admin, deleted): %v", err)
	}
	if adminTrash.Msg.GetTotal() != 1 || adminTrash.Msg.GetExamRooms()[0].GetId() != roomID {
		t.Fatalf("admin trash = %v, want room %d", adminTrash.Msg.GetExamRooms(), roomID)
	}
	if got := adminTrash.Msg.GetExamRooms()[0]; got.GetDeletedAt() == "" || got.GetQuestionCount() != 1 {
		t.Fatalf("trash room = %+v, want deleted_at set and question_count 1", got)
	}
	adminLive, err := env.rooms.ListExamRooms(adminCtx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms(admin): %v", err)
	}
	if adminLive.Msg.GetTotal() != 0 {
		t.Fatalf("admin live total = %d, want 0", adminLive.Msg.GetTotal())
	}
	questionTrash, err := env.question.ListQuestions(adminCtx, connect.NewRequest(&zerxv1.ListQuestionsRequest{Deleted: true, ExamRoomId: roomID}))
	if err != nil {
		t.Fatalf("ListQuestions(admin, deleted): %v", err)
	}
	if questionTrash.Msg.GetTotal() != 1 || questionTrash.Msg.GetQuestions()[0].GetDeletedAt() == "" || questionTrash.Msg.GetQuestions()[0].GetExamRoomName() != "Blob Room" {
		t.Fatalf("question trash = %v, want 1 row with deleted_at and room name", questionTrash.Msg.GetQuestions())
	}

	// Purge: rows and blob gone.
	if _, err := env.rooms.PurgeExamRoom(adminCtx, connect.NewRequest(&zerxv1.PurgeExamRoomRequest{Id: roomID})); err != nil {
		t.Fatalf("PurgeExamRoom: %v", err)
	}
	if _, _, err := env.store.Open(ctx, key); err == nil {
		t.Fatalf("screenshot blob still readable after purge")
	}
	if n := countUnscoped(t, env.db, &model.ExamRoom{}, "id = ?", roomID); n != 0 {
		t.Fatalf("exam room rows after purge = %d, want 0", n)
	}
	for _, m := range []any{&model.Report{}, &model.Question{}} {
		if n := countUnscoped(t, env.db, m, "exam_room_id = ?", roomID); n != 0 {
			t.Fatalf("%T rows after purge = %d, want 0", m, n)
		}
	}
	if n := countUnscoped(t, env.db, &model.File{}, "key = ?", key); n != 0 {
		t.Fatalf("file rows after purge = %d, want 0", n)
	}
	if _, err := env.rooms.PurgeExamRoom(adminCtx, connect.NewRequest(&zerxv1.PurgeExamRoomRequest{Id: roomID})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("PurgeExamRoom(again) error = %v, want CodeNotFound", err)
	}
}

// TestPurgeQuestionsRemovesLiveAndSoftDeletedRows: DeleteQuestion keeps the
// row; PurgeQuestions removes both a soft-deleted and a live question in one
// call and reports the count.
func TestPurgeQuestionsRemovesLiveAndSoftDeletedRows(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)
	adminCtx, _ := userCtx(t, env.db, "root@b.com", model.RoleAdmin)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Purge Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	env.ai.text = `{"isQuizPage": true, "questions": [{"type": "short", "stem": "a"}, {"type": "short", "stem": "b"}]}`
	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	ids := resp.Msg.GetQuestionIds()

	if _, err := env.question.DeleteQuestion(ctx, connect.NewRequest(&zerxv1.DeleteQuestionRequest{Id: ids[0]})); err != nil {
		t.Fatalf("DeleteQuestion: %v", err)
	}
	if n := countUnscoped(t, env.db, &model.Question{}, "id = ? AND deleted_at IS NOT NULL", ids[0]); n != 1 {
		t.Fatalf("soft-deleted rows = %d, want 1", n)
	}

	purged, err := env.question.PurgeQuestions(adminCtx, connect.NewRequest(&zerxv1.PurgeQuestionsRequest{Ids: []uint64{ids[0], ids[1], 999999}}))
	if err != nil {
		t.Fatalf("PurgeQuestions: %v", err)
	}
	if purged.Msg.GetPurged() != 2 {
		t.Fatalf("purged = %d, want 2", purged.Msg.GetPurged())
	}
	if n := countUnscoped(t, env.db, &model.Question{}, "id IN ?", ids); n != 0 {
		t.Fatalf("question rows after purge = %d, want 0", n)
	}
}

// TestRestoreExamRoomRevivesCascadeOnly: restoring a trashed room brings back
// the room, the report, its screenshot file row and the questions deleted with
// it, but leaves a question the owner had trashed earlier in the trash.
// Restoring a live room is NotFound; users can see the room again afterwards.
func TestRestoreExamRoomRevivesCascadeOnly(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)
	adminCtx, _ := userCtx(t, env.db, "root@b.com", model.RoleAdmin)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Restore Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	roomID := room.Msg.GetId()
	env.ai.text = `{"isQuizPage": true, "questions": [{"type": "short", "stem": "a"}, {"type": "short", "stem": "b"}]}`
	req := analyzeReq(roomID, "")
	req.Screenshot = &zerxv1.ScreenshotInput{Data: []byte("fake-jpeg-bytes"), MimeType: "image/jpeg", Width: 8, Height: 6}
	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	ids := resp.Msg.GetQuestionIds()
	key := fmt.Sprintf("exam/%d/%d.jpg", roomID, resp.Msg.GetReportId())

	if _, err := env.rooms.RestoreExamRoom(adminCtx, connect.NewRequest(&zerxv1.RestoreExamRoomRequest{Id: roomID})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("RestoreExamRoom(live) error = %v, want CodeNotFound", err)
	}

	// ids[0] was trashed well before the room (backdate to escape the cascade window).
	if _, err := env.question.DeleteQuestion(ctx, connect.NewRequest(&zerxv1.DeleteQuestionRequest{Id: ids[0]})); err != nil {
		t.Fatalf("DeleteQuestion: %v", err)
	}
	if err := env.db.Unscoped().Model(&model.Question{}).Where("id = ?", ids[0]).Update("deleted_at", time.Now().Add(-2*time.Minute)).Error; err != nil {
		t.Fatalf("backdate: %v", err)
	}
	if _, err := env.rooms.DeleteExamRoom(ctx, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: roomID})); err != nil {
		t.Fatalf("DeleteExamRoom: %v", err)
	}

	if _, err := env.rooms.RestoreExamRoom(adminCtx, connect.NewRequest(&zerxv1.RestoreExamRoomRequest{Id: roomID})); err != nil {
		t.Fatalf("RestoreExamRoom: %v", err)
	}
	live, err := env.rooms.ListExamRooms(ctx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms(user): %v", err)
	}
	if live.Msg.GetTotal() != 1 || live.Msg.GetExamRooms()[0].GetQuestionCount() != 1 {
		t.Fatalf("user rooms after restore = %v, want room with 1 live question", live.Msg.GetExamRooms())
	}
	if n := countUnscoped(t, env.db, &model.Question{}, "id = ? AND deleted_at IS NULL", ids[1]); n != 1 {
		t.Fatalf("cascade question live rows = %d, want 1", n)
	}
	if n := countUnscoped(t, env.db, &model.Question{}, "id = ? AND deleted_at IS NOT NULL", ids[0]); n != 1 {
		t.Fatalf("individually trashed question still trashed rows = %d, want 1", n)
	}
	if n := countUnscoped(t, env.db, &model.Report{}, "exam_room_id = ? AND deleted_at IS NULL", roomID); n != 1 {
		t.Fatalf("live report rows = %d, want 1", n)
	}
	if n := countUnscoped(t, env.db, &model.File{}, "key = ? AND deleted_at IS NULL", key); n != 1 {
		t.Fatalf("live file rows = %d, want 1", n)
	}
}

// countUnscoped counts rows of table m matching cond, including soft-deleted ones.
func countUnscoped(t *testing.T, db *gorm.DB, m any, cond string, args ...any) int64 {
	t.Helper()
	var n int64
	if err := db.Unscoped().Model(m).Where(cond, args...).Count(&n).Error; err != nil {
		t.Fatalf("count %T: %v", m, err)
	}
	return n
}

func TestDeleteQuestionsBatch(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)

	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Batch Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	env.ai.text = `{"isQuizPage": true, "questions": [{"type": "short", "stem": "a"}, {"type": "short", "stem": "b"}, {"type": "short", "stem": "c"}]}`
	resp, err := env.question.AnalyzePage(ctx, connect.NewRequest(analyzeReq(room.Msg.GetId(), "")))
	if err != nil {
		t.Fatalf("AnalyzePage: %v", err)
	}
	ids := resp.Msg.GetQuestionIds()

	// Two real ids plus one that never existed: the batch succeeds and reports
	// only the rows actually removed.
	del, err := env.question.DeleteQuestions(ctx, connect.NewRequest(&zerxv1.DeleteQuestionsRequest{Ids: []uint64{ids[0], ids[1], 999999}}))
	if err != nil {
		t.Fatalf("DeleteQuestions: %v", err)
	}
	if del.Msg.GetDeleted() != 2 {
		t.Fatalf("deleted = %d, want 2", del.Msg.GetDeleted())
	}

	listResp, err := env.question.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 1 || listResp.Msg.GetQuestions()[0].GetId() != ids[2] {
		t.Fatalf("remaining questions = %v, want only %d", listResp.Msg.GetQuestions(), ids[2])
	}

	// Deleting an already-deleted id is a no-op, not an error.
	del, err = env.question.DeleteQuestions(ctx, connect.NewRequest(&zerxv1.DeleteQuestionsRequest{Ids: []uint64{ids[0]}}))
	if err != nil {
		t.Fatalf("DeleteQuestions(again): %v", err)
	}
	if del.Msg.GetDeleted() != 0 {
		t.Fatalf("deleted (again) = %d, want 0", del.Msg.GetDeleted())
	}
}
