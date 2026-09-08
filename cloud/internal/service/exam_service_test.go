package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/structpb"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// newExamTestServices wires an ExamRoomService and QuestionService against a
// fresh in-memory DB and a local-disk storage backend under a temp dir.
func newExamTestServices(t *testing.T) (*ExamRoomService, *QuestionService) {
	t.Helper()
	db := newTestDB(t)

	storageCfg := config.StorageConfig{
		Driver:       "local",
		LocalDir:     t.TempDir(),
		LocalBaseURL: "/uploads",
		SignedURLTTL: time.Hour,
	}
	store, err := storage.New(storageCfg)
	if err != nil {
		t.Fatalf("storage.New: %v", err)
	}
	m := media.New(store, storageCfg, []byte("test-sign-key"))

	return NewExamRoomService(db, store), NewQuestionService(db, store, m)
}

func TestSubmitReportRoundTrip(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc := newExamTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{
		Name: "Room A", Description: "d", Status: true,
	}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	extra, err := structpb.NewStruct(map[string]any{
		"title":      "Quiz 1",
		"difficulty": 3.0,
		"verified":   true,
		"note":       nil,
		"tags":       []any{"algebra", "basic"},
	})
	if err != nil {
		t.Fatalf("NewStruct: %v", err)
	}

	req := &zerxv1.SubmitReportRequest{
		ExamCode: room.Msg.GetCode(),
		Url:      "https://example.com/quiz",
		Title:    "Quiz Page",
		Analysis: &zerxv1.PageAnalysisInput{
			IsQuizPage: true,
			Reason:     "looks like a quiz",
			Title:      new("Midterm"),
			Questions: []*zerxv1.QuestionInput{
				{
					Index: new(int32(1)),
					Type:  "single",
					Stem:  "What is 2+2?",
					Options: []*zerxv1.QuestionOption{
						{Label: "A", Text: "3"},
						{Label: "B", Text: "4"},
					},
					Score:  new(2.5),
					Answer: new("B"),
					Extra:  extra,
				},
				{
					Type: "short",
					Stem: "Explain something",
				},
			},
		},
		Screenshot: &zerxv1.ScreenshotInput{
			Data:       []byte("fake-jpeg-bytes"),
			MimeType:   "image/jpeg",
			Width:      800,
			Height:     600,
			CapturedAt: "2024-01-01T00:00:00Z",
		},
	}

	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	if submitResp.Msg.GetReportId() == 0 {
		t.Fatalf("expected non-zero report id")
	}
	if len(submitResp.Msg.GetQuestionIds()) != 2 {
		t.Fatalf("expected 2 question ids, got %d", len(submitResp.Msg.GetQuestionIds()))
	}

	// --- question 1: every optional field set ---
	q1Resp, err := qSvc.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: submitResp.Msg.GetQuestionIds()[0]}))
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
	shot := rep1.GetScreenshot()
	if shot == nil || shot.GetUrl() == "" {
		t.Fatalf("report screenshot = %+v, want non-empty url", shot)
	}
	if shot.GetWidth() != 800 || shot.GetHeight() != 600 || shot.GetCapturedAt() != "2024-01-01T00:00:00Z" {
		t.Fatalf("report screenshot dims = %dx%d @ %s, want 800x600 @ 2024-01-01T00:00:00Z",
			shot.GetWidth(), shot.GetHeight(), shot.GetCapturedAt())
	}

	// --- question 2: every optional field unset, no options ---
	q2Resp, err := qSvc.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: submitResp.Msg.GetQuestionIds()[1]}))
	if err != nil {
		t.Fatalf("GetQuestion(q2): %v", err)
	}
	q2 := q2Resp.Msg.GetQuestion()
	if q2.Index != nil {
		t.Fatalf("q2 index = %v, want unset", q2.Index)
	}
	if q2.Score != nil {
		t.Fatalf("q2 score = %v, want unset", q2.Score)
	}
	if q2.Answer != nil {
		t.Fatalf("q2 answer = %v, want unset", q2.Answer)
	}
	if len(q2.GetOptions()) != 0 {
		t.Fatalf("q2 options = %+v, want empty", q2.GetOptions())
	}

	// --- ListQuestions: total + denormalized context ---
	listResp, err := qSvc.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 2 {
		t.Fatalf("ListQuestions total = %d, want 2", listResp.Msg.GetTotal())
	}
	for _, q := range listResp.Msg.GetQuestions() {
		if q.GetExamRoomName() != "Room A" {
			t.Fatalf("question exam_room_name = %q, want Room A", q.GetExamRoomName())
		}
		if q.GetPageUrl() != req.GetUrl() {
			t.Fatalf("question page_url = %q, want %q", q.GetPageUrl(), req.GetUrl())
		}
	}
	ids := submitResp.Msg.GetQuestionIds()
	if got := listResp.Msg.GetQuestions(); got[0].GetId() != ids[1] || got[1].GetId() != ids[0] {
		t.Fatalf("default order ids = [%d %d], want newest first [%d %d]", got[0].GetId(), got[1].GetId(), ids[1], ids[0])
	}
	// sort=index: numbered questions first (ascending), unset numbers last.
	byIndex, err := qSvc.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId(), Sort: "index"}))
	if err != nil {
		t.Fatalf("ListQuestions(sort=index): %v", err)
	}
	if got := byIndex.Msg.GetQuestions(); len(got) != 2 || got[0].GetId() != ids[0] || got[1].GetId() != ids[1] {
		t.Fatalf("index order = %+v, want [%d %d]", got, ids[0], ids[1])
	}

	// --- ListExamRooms: per-room question_count comes from a raw GROUP BY ---
	rooms, err := roomSvc.ListExamRooms(ctx, connect.NewRequest(&zerxv1.ListExamRoomsRequest{}))
	if err != nil {
		t.Fatalf("ListExamRooms: %v", err)
	}
	if got := rooms.Msg.GetExamRooms(); len(got) != 1 || got[0].GetQuestionCount() != 2 {
		t.Fatalf("ListExamRooms question_count = %+v, want one room with 2", got)
	}
}

func TestSubmitReportRejectsUnknownOrDisabledRoom(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc := newExamTestServices(t)

	baseReq := func(code string) *zerxv1.SubmitReportRequest {
		return &zerxv1.SubmitReportRequest{
			ExamCode: code,
			Url:      "https://example.com/quiz",
			Analysis: &zerxv1.PageAnalysisInput{
				Reason:    "n/a",
				Questions: []*zerxv1.QuestionInput{{Type: "short", Stem: "x"}},
			},
		}
	}

	if _, err := qSvc.SubmitReport(ctx, connect.NewRequest(baseReq("unknown-code"))); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unknown code error = %v, want CodeNotFound", err)
	}

	disabled, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Disabled", Status: false}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	if _, err := qSvc.SubmitReport(ctx, connect.NewRequest(baseReq(disabled.Msg.GetCode()))); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("disabled room error = %v, want CodeFailedPrecondition", err)
	}
}

func TestDeleteExamRoomCascades(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc := newExamTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Cascade Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(&zerxv1.SubmitReportRequest{
		ExamCode: room.Msg.GetCode(),
		Url:      "https://example.com/quiz",
		Analysis: &zerxv1.PageAnalysisInput{
			Reason:    "n/a",
			Questions: []*zerxv1.QuestionInput{{Type: "short", Stem: "x"}},
		},
	}))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	questionID := submitResp.Msg.GetQuestionIds()[0]

	if _, err := roomSvc.DeleteExamRoom(ctx, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: room.Msg.GetId()})); err != nil {
		t.Fatalf("DeleteExamRoom: %v", err)
	}

	listResp, err := qSvc.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 0 {
		t.Fatalf("ListQuestions total after delete = %d, want 0", listResp.Msg.GetTotal())
	}

	if _, err := qSvc.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: questionID})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetQuestion after cascade delete error = %v, want CodeNotFound", err)
	}
}

func TestDeleteExamRoomRemovesScreenshotBlobs(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc := newExamTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Blob Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(&zerxv1.SubmitReportRequest{
		ExamCode: room.Msg.GetCode(),
		Url:      "https://example.com/quiz",
		Analysis: &zerxv1.PageAnalysisInput{Reason: "n/a", Questions: []*zerxv1.QuestionInput{{Type: "short", Stem: "x"}}},
		Screenshot: &zerxv1.ScreenshotInput{
			Data: []byte("fake-jpeg-bytes"), MimeType: "image/jpeg", Width: 8, Height: 6,
		},
	}))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	key := fmt.Sprintf("exam/%d/%d.jpg", room.Msg.GetId(), submitResp.Msg.GetReportId())
	if _, _, err := qSvc.store.Open(ctx, key); err != nil {
		t.Fatalf("screenshot blob missing before delete: %v", err)
	}

	if _, err := roomSvc.DeleteExamRoom(ctx, connect.NewRequest(&zerxv1.DeleteExamRoomRequest{Id: room.Msg.GetId()})); err != nil {
		t.Fatalf("DeleteExamRoom: %v", err)
	}

	if _, _, err := qSvc.store.Open(ctx, key); err == nil {
		t.Fatalf("screenshot blob still readable after room delete")
	}
	files, err := gorm.G[model.File](qSvc.db).Where("key = ?", key).Find(ctx)
	if err != nil {
		t.Fatalf("find files: %v", err)
	}
	if len(files) != 0 {
		t.Fatalf("file row still visible after room delete: %+v", files)
	}
}

func TestDeleteQuestionsBatch(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc := newExamTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Batch Room", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(&zerxv1.SubmitReportRequest{
		ExamCode: room.Msg.GetCode(),
		Url:      "https://example.com/quiz",
		Analysis: &zerxv1.PageAnalysisInput{Reason: "n/a", Questions: []*zerxv1.QuestionInput{
			{Type: "short", Stem: "a"}, {Type: "short", Stem: "b"}, {Type: "short", Stem: "c"},
		}},
	}))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	ids := submitResp.Msg.GetQuestionIds()

	// Two real ids plus one that never existed: the batch succeeds and reports
	// only the rows actually removed.
	resp, err := qSvc.DeleteQuestions(ctx, connect.NewRequest(&zerxv1.DeleteQuestionsRequest{Ids: []uint64{ids[0], ids[1], 999999}}))
	if err != nil {
		t.Fatalf("DeleteQuestions: %v", err)
	}
	if resp.Msg.GetDeleted() != 2 {
		t.Fatalf("deleted = %d, want 2", resp.Msg.GetDeleted())
	}

	listResp, err := qSvc.ListQuestions(ctx, connect.NewRequest(&zerxv1.ListQuestionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListQuestions: %v", err)
	}
	if listResp.Msg.GetTotal() != 1 || listResp.Msg.GetQuestions()[0].GetId() != ids[2] {
		t.Fatalf("remaining questions = %v, want only %d", listResp.Msg.GetQuestions(), ids[2])
	}

	// Deleting an already-deleted id is a no-op, not an error.
	resp, err = qSvc.DeleteQuestions(ctx, connect.NewRequest(&zerxv1.DeleteQuestionsRequest{Ids: []uint64{ids[0]}}))
	if err != nil {
		t.Fatalf("DeleteQuestions(again): %v", err)
	}
	if resp.Msg.GetDeleted() != 0 {
		t.Fatalf("deleted (again) = %d, want 0", resp.Msg.GetDeleted())
	}
}
