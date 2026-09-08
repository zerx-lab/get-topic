package service

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/model"
)

// saveTemplate stores a template for host and returns its id.
func saveTemplate(t *testing.T, env *examTestEnv, ctx context.Context, host, sig, body string) uint64 {
	t.Helper()
	res, err := env.templates.SavePageTemplate(ctx, connect.NewRequest(&zerxv1.SavePageTemplateRequest{Host: host, Signature: sig, Body: body}))
	if err != nil {
		t.Fatalf("SavePageTemplate: %v", err)
	}

	return res.Msg.GetTemplate().GetId()
}

func submitReq(roomID, templateID uint64, url string, stems ...string) *zerxv1.SubmitPageRequest {
	qs := make([]*zerxv1.QuestionInput, 0, len(stems))
	for _, s := range stems {
		qs = append(qs, &zerxv1.QuestionInput{Type: "short", Stem: s})
	}

	return &zerxv1.SubmitPageRequest{
		ExamRoomId: roomID,
		Url:        url,
		Title:      "T",
		Analysis:   &zerxv1.PageAnalysis{IsQuizPage: true, Reason: "模板", Questions: qs},
		TemplateId: templateID,
	}
}

func TestSubmitPageStoresAndChargesWithoutAI(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 100)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	tplID := saveTemplate(t, env, ctx, "example.com", "sig-1", `{"version":1}`)

	resp, err := env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID, "https://Example.com/quiz?p=2", "a", "b")))
	if err != nil {
		t.Fatalf("SubmitPage: %v", err)
	}
	if env.ai.calls != 0 {
		t.Fatalf("AI called %d times, want 0", env.ai.calls)
	}
	if resp.Msg.GetChargedCents() != 20 || resp.Msg.GetBalanceCents() != 80 || len(resp.Msg.GetQuestionIds()) != 2 {
		t.Fatalf("resp = %+v, want charged 20 / balance 80 / 2 questions", resp.Msg)
	}
	rep, err := gorm.G[model.Report](env.db).Where("id = ?", resp.Msg.GetReportId()).First(context.Background())
	if err != nil {
		t.Fatalf("report: %v", err)
	}
	if rep.TemplateID == nil || *rep.TemplateID != tplID {
		t.Fatalf("report.TemplateID = %v, want %d", rep.TemplateID, tplID)
	}
	qs, err := gorm.G[model.Question](env.db).Where("report_id = ?", rep.ID).Order("id ASC").Find(context.Background())
	if err != nil {
		t.Fatalf("questions: %v", err)
	}
	if len(qs) != 2 || qs[0].Index == nil || *qs[0].Index != 1 || qs[1].Index == nil || *qs[1].Index != 2 {
		t.Fatalf("questions = %+v, want indexes 1,2 backfilled", qs)
	}
	tpl, err := gorm.G[model.PageTemplate](env.db).Where("id = ?", tplID).First(context.Background())
	if err != nil {
		t.Fatalf("template: %v", err)
	}
	if tpl.Hits != 1 || tpl.LastHitAt == nil {
		t.Fatalf("template hits/last_hit_at = %d/%v, want 1/set", tpl.Hits, tpl.LastHitAt)
	}
	ledger, err := gorm.G[model.BalanceTransaction](env.db).Where("user_id = ?", uid).Find(context.Background())
	if err != nil {
		t.Fatalf("ledger: %v", err)
	}
	if len(ledger) != 1 || ledger[0].AmountCents != -20 || !strings.Contains(ledger[0].Note, "模板") {
		t.Fatalf("ledger = %+v, want one -20 entry noted as 模板", ledger)
	}
	detail, err := env.question.GetQuestion(ctx, connect.NewRequest(&zerxv1.GetQuestionRequest{Id: resp.Msg.GetQuestionIds()[0]}))
	if err != nil {
		t.Fatalf("GetQuestion: %v", err)
	}
	if got := detail.Msg.GetReport().GetTemplateId(); got != tplID {
		t.Fatalf("report.template_id = %d, want %d", got, tplID)
	}
}

func TestSubmitPageRejectsForeignTemplateHost(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 100)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	tplID := saveTemplate(t, env, ctx, "other.com", "sig-1", `{"version":1}`)

	_, err = env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID, "https://example.com/x", "a")))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SubmitPage = %v, want InvalidArgument", err)
	}
	_, err = env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID+100, "https://other.com/x", "a")))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SubmitPage unknown template = %v, want InvalidArgument", err)
	}
	if got := balance(t, env.db, uid); got != 100 {
		t.Fatalf("balance = %d, want untouched 100", got)
	}
}

func TestSubmitPageRequiresBalance(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 5)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	tplID := saveTemplate(t, env, ctx, "example.com", "sig-1", `{"version":1}`)

	_, err = env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID, "https://example.com/x", "a")))
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("SubmitPage = %v, want ResourceExhausted", err)
	}
	if _, err := env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID, "https://example.com/x"))); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("SubmitPage without questions = %v, want balance gate first", err)
	}
}

func TestSubmitPageRejectsEmptyAnalysis(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)
	room, err := env.rooms.CreateExamRoom(ctx, connect.NewRequest(&zerxv1.CreateExamRoomRequest{Name: "R", Status: true}))
	if err != nil {
		t.Fatalf("CreateExamRoom: %v", err)
	}
	tplID := saveTemplate(t, env, ctx, "example.com", "sig-1", `{"version":1}`)

	_, err = env.question.SubmitPage(ctx, connect.NewRequest(submitReq(room.Msg.GetId(), tplID, "https://example.com/x")))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("SubmitPage = %v, want InvalidArgument", err)
	}
}

func TestPageTemplateSaveUpsertAndFailureDisables(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	other, otherID := userCtx(t, env.db, "b@b.com", model.RoleUser)

	first, err := env.templates.SavePageTemplate(ctx, connect.NewRequest(&zerxv1.SavePageTemplateRequest{Host: "example.com", Signature: "sig", Body: `{"v":1}`}))
	if err != nil {
		t.Fatalf("SavePageTemplate: %v", err)
	}
	if first.Msg.GetTemplate().GetVersion() != 1 || first.Msg.GetTemplate().GetCreatedBy() != uid {
		t.Fatalf("first save = %+v, want version 1 by %d", first.Msg.GetTemplate(), uid)
	}
	same, err := env.templates.SavePageTemplate(other, connect.NewRequest(&zerxv1.SavePageTemplateRequest{Host: "example.com", Signature: "sig", Body: `{"v":1}`}))
	if err != nil {
		t.Fatalf("SavePageTemplate same body: %v", err)
	}
	if same.Msg.GetTemplate().GetVersion() != 1 || same.Msg.GetTemplate().GetCreatedBy() != uid {
		t.Fatalf("identical body must be a no-op, got %+v", same.Msg.GetTemplate())
	}
	if _, err := env.templates.SavePageTemplate(ctx, connect.NewRequest(&zerxv1.SavePageTemplateRequest{Host: "example.com", Signature: "sig", Body: `[1]`})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("non-object body = %v, want InvalidArgument", err)
	}

	id := first.Msg.GetTemplate().GetId()
	var last *zerxv1.ReportPageTemplateFailureResponse
	for i := range model.MaxPageTemplateFailures {
		res, err := env.templates.ReportPageTemplateFailure(ctx, connect.NewRequest(&zerxv1.ReportPageTemplateFailureRequest{TemplateId: id}))
		if err != nil {
			t.Fatalf("ReportPageTemplateFailure #%d: %v", i+1, err)
		}
		if want := i+1 >= model.MaxPageTemplateFailures; res.Msg.GetDisabled() != want {
			t.Fatalf("failure #%d disabled = %v, want %v", i+1, res.Msg.GetDisabled(), want)
		}
		last = res.Msg
	}
	if !last.GetDisabled() {
		t.Fatalf("template still enabled after %d failures", model.MaxPageTemplateFailures)
	}
	list, err := env.templates.ListPageTemplates(other, connect.NewRequest(&zerxv1.ListPageTemplatesRequest{Host: "example.com"}))
	if err != nil {
		t.Fatalf("ListPageTemplates: %v", err)
	}
	if len(list.Msg.GetTemplates()) != 0 {
		t.Fatalf("disabled template still listed: %+v", list.Msg.GetTemplates())
	}
	all, err := env.templates.ListAllPageTemplates(ctx, connect.NewRequest(&zerxv1.ListAllPageTemplatesRequest{Host: "example"}))
	if err != nil {
		t.Fatalf("ListAllPageTemplates: %v", err)
	}
	if all.Msg.GetTotal() != 1 || !all.Msg.GetTemplates()[0].GetDisabled() || all.Msg.GetTemplates()[0].GetBody() != `{"v":1}` {
		t.Fatalf("ListAll = %+v, want the disabled template with body", all.Msg)
	}

	second, err := env.templates.SavePageTemplate(other, connect.NewRequest(&zerxv1.SavePageTemplateRequest{Host: "example.com", Signature: "sig", Body: `{"v":2}`}))
	if err != nil {
		t.Fatalf("SavePageTemplate new body: %v", err)
	}
	tpl := second.Msg.GetTemplate()
	if tpl.GetId() != id || tpl.GetVersion() != 2 || tpl.GetFailures() != 0 || tpl.GetDisabled() || tpl.GetCreatedBy() != otherID {
		t.Fatalf("re-learned template = %+v, want same id, version 2, failures 0, by %d", tpl, otherID)
	}
	list, err = env.templates.ListPageTemplates(ctx, connect.NewRequest(&zerxv1.ListPageTemplatesRequest{Host: "example.com"}))
	if err != nil {
		t.Fatalf("ListPageTemplates: %v", err)
	}
	if len(list.Msg.GetTemplates()) != 1 || list.Msg.GetTemplates()[0].GetBody() != `{"v":2}` {
		t.Fatalf("re-learned template not served: %+v", list.Msg.GetTemplates())
	}

	if _, err := env.templates.DeletePageTemplate(ctx, connect.NewRequest(&zerxv1.DeletePageTemplateRequest{Id: id})); err != nil {
		t.Fatalf("DeletePageTemplate: %v", err)
	}
	if _, err := env.templates.DeletePageTemplate(ctx, connect.NewRequest(&zerxv1.DeletePageTemplateRequest{Id: id})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("second delete = %v, want NotFound", err)
	}
	if _, err := env.templates.ReportPageTemplateFailure(ctx, connect.NewRequest(&zerxv1.ReportPageTemplateFailureRequest{TemplateId: id})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("failure on deleted = %v, want NotFound", err)
	}
}
