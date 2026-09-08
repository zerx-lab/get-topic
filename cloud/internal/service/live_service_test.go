package service

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// newLiveTestServices wires an ExamRoomService, QuestionService, and
// LiveService against a fresh in-memory DB and a local-disk storage backend
// under a temp dir (same wiring as newExamTestServices, plus LiveService).
func newLiveTestServices(t *testing.T) (*ExamRoomService, *QuestionService, *LiveService) {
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

	return NewExamRoomService(db, store), NewQuestionService(db, store, m), NewLiveService(db, m)
}

// oneQuestionReport builds a minimal SubmitReportRequest for examCode with a
// single question, optionally carrying a live session token.
func oneQuestionReport(examCode, sessionToken string) *zerxv1.SubmitReportRequest {
	return &zerxv1.SubmitReportRequest{
		ExamCode:     examCode,
		SessionToken: sessionToken,
		Url:          "https://example.com/quiz",
		Title:        "Quiz Page",
		Analysis: &zerxv1.PageAnalysisInput{
			IsQuizPage: true,
			Reason:     "looks like a quiz",
			Questions: []*zerxv1.QuestionInput{
				{Type: "single", Stem: "What is 2+2?", Options: []*zerxv1.QuestionOption{
					{Label: "A", Text: "3"},
					{Label: "B", Text: "4"},
				}},
			},
		},
	}
}

func TestLiveSessionOpenAndSyncMirrorsReport(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc, liveSvc := newLiveTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	openResp, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{
		ExamCode: room.Msg.GetCode(), ClientLabel: "Chrome / plugin", PageUrl: "https://example.com", PageTitle: "start",
	}))
	if err != nil {
		t.Fatalf("OpenLiveSession: %v", err)
	}
	if openResp.Msg.GetSessionId() == 0 || openResp.Msg.GetSessionToken() == "" {
		t.Fatalf("OpenLiveSession response = %+v, want non-zero id and token", openResp.Msg)
	}

	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(oneQuestionReport(room.Msg.GetCode(), openResp.Msg.GetSessionToken())))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	reportID := submitResp.Msg.GetReportId()
	questionID := submitResp.Msg.GetQuestionIds()[0]

	// SubmitReport with a session token mirrors the report into the session.
	get1, err := liveSvc.GetLiveSession(ctx, connect.NewRequest(&zerxv1.GetLiveSessionRequest{SessionId: openResp.Msg.GetSessionId()}))
	if err != nil {
		t.Fatalf("GetLiveSession(1): %v", err)
	}
	if get1.Msg.GetSession().GetCurrentReportId() != reportID {
		t.Fatalf("session current_report_id = %d, want %d", get1.Msg.GetSession().GetCurrentReportId(), reportID)
	}
	if get1.Msg.GetReport().GetId() != reportID {
		t.Fatalf("session report id = %d, want %d", get1.Msg.GetReport().GetId(), reportID)
	}

	// Sync with report_id=0 (navigated away) clears the pointer; not assisting -> no answers.
	sync1, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{
		SessionToken: openResp.Msg.GetSessionToken(), PageUrl: "https://example.com/other", PageTitle: "other", ReportId: 0,
	}))
	if err != nil {
		t.Fatalf("SyncLiveSession(clear): %v", err)
	}
	if sync1.Msg.GetAssisting() || len(sync1.Msg.GetAnswers()) != 0 {
		t.Fatalf("sync1 = %+v, want assisting=false and no answers", sync1.Msg)
	}

	get2, err := liveSvc.GetLiveSession(ctx, connect.NewRequest(&zerxv1.GetLiveSessionRequest{SessionId: openResp.Msg.GetSessionId()}))
	if err != nil {
		t.Fatalf("GetLiveSession(2): %v", err)
	}
	if get2.Msg.GetSession().GetCurrentReportId() != 0 || get2.Msg.GetReport() != nil {
		t.Fatalf("session after clear = %+v, want current_report_id=0 and no report", get2.Msg.GetSession())
	}

	// Sync back onto the report with a user answer writes user_answer.
	sync2, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{
		SessionToken: openResp.Msg.GetSessionToken(), ReportId: reportID,
		Answers: []*zerxv1.LiveAnswerState{{QuestionId: questionID, UserAnswer: "A"}},
	}))
	if err != nil {
		t.Fatalf("SyncLiveSession(answer): %v", err)
	}
	if sync2.Msg.GetAssisting() || len(sync2.Msg.GetAnswers()) != 0 {
		t.Fatalf("sync2 = %+v, want assisting=false and no answers (not assisting)", sync2.Msg)
	}

	get3, err := liveSvc.GetLiveSession(ctx, connect.NewRequest(&zerxv1.GetLiveSessionRequest{SessionId: openResp.Msg.GetSessionId()}))
	if err != nil {
		t.Fatalf("GetLiveSession(3): %v", err)
	}
	qs := get3.Msg.GetQuestions()
	if len(qs) != 1 || qs[0].GetUserAnswer() != "A" {
		t.Fatalf("questions after sync = %+v, want one question with user_answer=A", qs)
	}
}

func TestLiveSyncRejectsUnknownToken(t *testing.T) {
	ctx := context.Background()
	_, _, liveSvc := newLiveTestServices(t)

	_, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: "bogus-token"}))
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("sync with unknown token error = %v, want CodeNotFound", err)
	}
}

func TestLiveAssistingIsExclusivePerRoom(t *testing.T) {
	ctx := context.Background()
	roomSvc, _, liveSvc := newLiveTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	openA, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{ExamCode: room.Msg.GetCode(), ClientLabel: "A"}))
	if err != nil {
		t.Fatalf("OpenLiveSession(A): %v", err)
	}
	openB, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{ExamCode: room.Msg.GetCode(), ClientLabel: "B"}))
	if err != nil {
		t.Fatalf("OpenLiveSession(B): %v", err)
	}

	setA, err := liveSvc.SetLiveAssisting(ctx, connect.NewRequest(&zerxv1.SetLiveAssistingRequest{SessionId: openA.Msg.GetSessionId(), Assisting: true}))
	if err != nil {
		t.Fatalf("SetLiveAssisting(A): %v", err)
	}
	if !setA.Msg.GetAssisting() {
		t.Fatalf("session A assisting = false, want true")
	}

	setB, err := liveSvc.SetLiveAssisting(ctx, connect.NewRequest(&zerxv1.SetLiveAssistingRequest{SessionId: openB.Msg.GetSessionId(), Assisting: true}))
	if err != nil {
		t.Fatalf("SetLiveAssisting(B): %v", err)
	}
	if !setB.Msg.GetAssisting() {
		t.Fatalf("session B assisting = false, want true")
	}

	getA, err := liveSvc.GetLiveSession(ctx, connect.NewRequest(&zerxv1.GetLiveSessionRequest{SessionId: openA.Msg.GetSessionId()}))
	if err != nil {
		t.Fatalf("GetLiveSession(A): %v", err)
	}
	if getA.Msg.GetSession().GetAssisting() {
		t.Fatalf("session A assisting after B takes over = true, want false")
	}
}

func TestLiveSetAnswerFlowsToSync(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc, liveSvc := newLiveTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	openResp, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{ExamCode: room.Msg.GetCode()}))
	if err != nil {
		t.Fatalf("OpenLiveSession: %v", err)
	}
	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(oneQuestionReport(room.Msg.GetCode(), openResp.Msg.GetSessionToken())))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}
	reportID := submitResp.Msg.GetReportId()
	questionID := submitResp.Msg.GetQuestionIds()[0]

	if _, err := liveSvc.SetLiveAssisting(ctx, connect.NewRequest(&zerxv1.SetLiveAssistingRequest{SessionId: openResp.Msg.GetSessionId(), Assisting: true})); err != nil {
		t.Fatalf("SetLiveAssisting: %v", err)
	}

	setResp, err := liveSvc.SetLiveAnswer(ctx, connect.NewRequest(&zerxv1.SetLiveAnswerRequest{QuestionId: questionID, Answer: "B", Note: "check this"}))
	if err != nil {
		t.Fatalf("SetLiveAnswer: %v", err)
	}
	if setResp.Msg.GetQuestion().GetRemoteAnswer() != "B" || setResp.Msg.GetQuestion().GetRemoteNote() != "check this" {
		t.Fatalf("SetLiveAnswer question = %+v, want remote_answer=B remote_note='check this'", setResp.Msg.GetQuestion())
	}

	syncResp, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: openResp.Msg.GetSessionToken(), ReportId: reportID}))
	if err != nil {
		t.Fatalf("SyncLiveSession: %v", err)
	}
	if !syncResp.Msg.GetAssisting() {
		t.Fatalf("sync assisting = false, want true")
	}
	answers := syncResp.Msg.GetAnswers()
	if len(answers) != 1 || answers[0].GetQuestionId() != questionID || answers[0].GetAnswer() != "B" || answers[0].GetNote() != "check this" {
		t.Fatalf("sync answers = %+v, want one LiveAnswer{question_id=%d, answer=B, note='check this'}", answers, questionID)
	}

	// Clearing the remote answer (empty string) removes it from future syncs.
	if _, err := liveSvc.SetLiveAnswer(ctx, connect.NewRequest(&zerxv1.SetLiveAnswerRequest{QuestionId: questionID, Answer: "", Note: ""})); err != nil {
		t.Fatalf("SetLiveAnswer(clear): %v", err)
	}
	syncResp2, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: openResp.Msg.GetSessionToken(), ReportId: reportID}))
	if err != nil {
		t.Fatalf("SyncLiveSession(after clear): %v", err)
	}
	if len(syncResp2.Msg.GetAnswers()) != 0 {
		t.Fatalf("sync answers after clear = %+v, want empty", syncResp2.Msg.GetAnswers())
	}
}

func TestSubmitReportRejectsForeignSessionToken(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc, liveSvc := newLiveTestServices(t)

	roomA, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom(A): %v", err)
	}
	roomB, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room B", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom(B): %v", err)
	}

	openA, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{ExamCode: roomA.Msg.GetCode()}))
	if err != nil {
		t.Fatalf("OpenLiveSession(A): %v", err)
	}

	_, err = qSvc.SubmitReport(ctx, connect.NewRequest(oneQuestionReport(roomB.Msg.GetCode(), openA.Msg.GetSessionToken())))
	if connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("SubmitReport with foreign session token error = %v, want CodePermissionDenied", err)
	}
}

func TestLiveNavRoundTrip(t *testing.T) {
	ctx := context.Background()
	roomSvc, _, liveSvc := newLiveTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	openResp, err := liveSvc.OpenLiveSession(ctx, connect.NewRequest(&zerxv1.OpenLiveSessionRequest{ExamCode: room.Msg.GetCode()}))
	if err != nil {
		t.Fatalf("OpenLiveSession: %v", err)
	}
	sessionID := openResp.Msg.GetSessionId()
	token := openResp.Msg.GetSessionToken()

	// Not assisting yet: SendLiveNav is rejected.
	if _, err := liveSvc.SendLiveNav(ctx, connect.NewRequest(&zerxv1.SendLiveNavRequest{SessionId: sessionID, Kind: "next"})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("SendLiveNav before assisting = %v, want FailedPrecondition", err)
	}

	if _, err := liveSvc.SetLiveAssisting(ctx, connect.NewRequest(&zerxv1.SetLiveAssistingRequest{SessionId: sessionID, Assisting: true})); err != nil {
		t.Fatalf("SetLiveAssisting: %v", err)
	}

	navResp, err := liveSvc.SendLiveNav(ctx, connect.NewRequest(&zerxv1.SendLiveNavRequest{SessionId: sessionID, Kind: "next"}))
	if err != nil {
		t.Fatalf("SendLiveNav(next): %v", err)
	}
	if pn := navResp.Msg.GetPendingNav(); pn.GetSeq() != 1 || pn.GetKind() != "next" {
		t.Fatalf("SendLiveNav(next) pending_nav = %+v, want seq=1 kind=next", pn)
	}

	sync1, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: token}))
	if err != nil {
		t.Fatalf("SyncLiveSession(1): %v", err)
	}
	if nav := sync1.Msg.GetNav(); nav.GetSeq() != 1 || nav.GetKind() != "next" {
		t.Fatalf("sync1 nav = %+v, want seq=1 kind=next", nav)
	}

	// A new command before the previous one is acknowledged replaces it.
	navResp2, err := liveSvc.SendLiveNav(ctx, connect.NewRequest(&zerxv1.SendLiveNavRequest{SessionId: sessionID, Kind: "jump", Index: 3}))
	if err != nil {
		t.Fatalf("SendLiveNav(jump): %v", err)
	}
	if pn := navResp2.Msg.GetPendingNav(); pn.GetSeq() != 2 || pn.GetKind() != "jump" || pn.GetIndex() != 3 {
		t.Fatalf("SendLiveNav(jump) pending_nav = %+v, want seq=2 kind=jump index=3", pn)
	}

	sync2, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: token}))
	if err != nil {
		t.Fatalf("SyncLiveSession(2): %v", err)
	}
	if nav := sync2.Msg.GetNav(); nav.GetSeq() != 2 || nav.GetKind() != "jump" || nav.GetIndex() != 3 {
		t.Fatalf("sync2 nav = %+v, want seq=2 kind=jump index=3", nav)
	}

	// Acknowledging seq 2 clears the pending command everywhere.
	sync3, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: token, NavAckSeq: 2}))
	if err != nil {
		t.Fatalf("SyncLiveSession(ack): %v", err)
	}
	if sync3.Msg.GetNav() != nil {
		t.Fatalf("sync3 nav = %+v, want nil", sync3.Msg.GetNav())
	}

	sync4, err := liveSvc.SyncLiveSession(ctx, connect.NewRequest(&zerxv1.SyncLiveSessionRequest{SessionToken: token}))
	if err != nil {
		t.Fatalf("SyncLiveSession(after ack): %v", err)
	}
	if sync4.Msg.GetNav() != nil {
		t.Fatalf("sync4 nav = %+v, want nil", sync4.Msg.GetNav())
	}

	getResp, err := liveSvc.GetLiveSession(ctx, connect.NewRequest(&zerxv1.GetLiveSessionRequest{SessionId: sessionID}))
	if err != nil {
		t.Fatalf("GetLiveSession: %v", err)
	}
	if pn := getResp.Msg.GetSession().GetPendingNav(); pn != nil {
		t.Fatalf("GetLiveSession pending_nav = %+v, want nil", pn)
	}

	listResp, err := liveSvc.ListLiveSessions(ctx, connect.NewRequest(&zerxv1.ListLiveSessionsRequest{ExamRoomId: room.Msg.GetId()}))
	if err != nil {
		t.Fatalf("ListLiveSessions: %v", err)
	}
	if len(listResp.Msg.GetSessions()) != 1 || listResp.Msg.GetSessions()[0].GetPendingNav() != nil {
		t.Fatalf("ListLiveSessions sessions = %+v, want one session with pending_nav=nil", listResp.Msg.GetSessions())
	}
}

func TestSubmitReportStoresNavigation(t *testing.T) {
	ctx := context.Background()
	roomSvc, qSvc, _ := newLiveTestServices(t)

	room, err := roomSvc.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "Room A", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}

	req := oneQuestionReport(room.Msg.GetCode(), "")
	req.Analysis.Navigation = &zerxv1.NavigationInput{HasNext: true, HasPrev: false, JumpIndexes: []int32{1, 2, 3}}
	submitResp, err := qSvc.SubmitReport(ctx, connect.NewRequest(req))
	if err != nil {
		t.Fatalf("SubmitReport: %v", err)
	}

	getResp, err := qSvc.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: submitResp.Msg.GetQuestionIds()[0]}))
	if err != nil {
		t.Fatalf("GetQuestion: %v", err)
	}
	nav := getResp.Msg.GetReport().GetNavigation()
	if !nav.GetHasNext() || nav.GetHasPrev() {
		t.Fatalf("report navigation has_next/has_prev = %+v, want has_next=true has_prev=false", nav)
	}
	if want := []int32{1, 2, 3}; len(nav.GetJumpIndexes()) != len(want) || nav.GetJumpIndexes()[0] != want[0] || nav.GetJumpIndexes()[1] != want[1] || nav.GetJumpIndexes()[2] != want[2] {
		t.Fatalf("report navigation jump_indexes = %v, want %v", nav.GetJumpIndexes(), want)
	}

	// A report with no navigation info stores/reads back the zero value
	// (has_next=false, has_prev=false, no jump indexes) rather than nil.
	req2 := oneQuestionReport(room.Msg.GetCode(), "")
	req2.Analysis.Navigation = nil
	submitResp2, err := qSvc.SubmitReport(ctx, connect.NewRequest(req2))
	if err != nil {
		t.Fatalf("SubmitReport(no nav): %v", err)
	}
	getResp2, err := qSvc.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: submitResp2.Msg.GetQuestionIds()[0]}))
	if err != nil {
		t.Fatalf("GetQuestion(no nav): %v", err)
	}
	nav2 := getResp2.Msg.GetReport().GetNavigation()
	if nav2.GetHasNext() || nav2.GetHasPrev() || len(nav2.GetJumpIndexes()) != 0 {
		t.Fatalf("report navigation (no nav) = %+v, want all zero values", nav2)
	}
}
