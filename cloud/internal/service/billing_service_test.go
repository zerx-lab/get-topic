package service

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/model"
)

func TestRedeemCodeCreditsOnce(t *testing.T) {
	env := newExamTestEnv(t)
	ctxAdmin, _ := userCtx(t, env.db, "admin@b.com", model.RoleAdmin)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 0)

	created, err := env.billing.CreateRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.CreateRedeemCodesRequest{Count: 2, AmountCents: 500, Batch: "promo"}))
	if err != nil {
		t.Fatalf("CreateRedeemCodes: %v", err)
	}
	if len(created.Msg.GetCodes()) != 2 || len(created.Msg.GetCodes()[0].GetCode()) != 16 {
		t.Fatalf("codes = %+v, want 2 x 16 chars", created.Msg.GetCodes())
	}
	code := created.Msg.GetCodes()[0].GetCode()

	// Users may type the code with separators / lowercase.
	typed := " " + code[:4] + "-" + code[4:8] + "-" + code[8:] + " "
	resp, err := env.billing.RedeemCode(ctx, connect.NewRequest(&zerxv1.RedeemCodeRequest{Code: typed}))
	if err != nil {
		t.Fatalf("RedeemCode: %v", err)
	}
	if resp.Msg.GetAmountCents() != 500 || resp.Msg.GetBalanceCents() != 500 {
		t.Fatalf("RedeemCode = %+v, want amount 500 balance 500", resp.Msg)
	}
	if got := balance(t, env.db, uid); got != 500 {
		t.Fatalf("balance = %d, want 500", got)
	}

	if _, err := env.billing.RedeemCode(ctx, connect.NewRequest(&zerxv1.RedeemCodeRequest{Code: code})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second RedeemCode = %v, want FailedPrecondition", err)
	}
	if got := balance(t, env.db, uid); got != 500 {
		t.Fatalf("balance after replay = %d, want 500", got)
	}

	ledger, err := gorm.G[model.BalanceTransaction](env.db).Where("user_id = ?", uid).Find(context.Background())
	if err != nil {
		t.Fatalf("ledger: %v", err)
	}
	if len(ledger) != 1 || ledger[0].Kind != model.TxKindRedeem || ledger[0].AmountCents != 500 || ledger[0].RefID != created.Msg.GetCodes()[0].GetId() {
		t.Fatalf("ledger = %+v, want one redeem entry", ledger)
	}

	// The admin list reports the used code as redeemed by uid.
	list, err := env.billing.ListRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.ListRedeemCodesRequest{Status: "redeemed"}))
	if err != nil {
		t.Fatalf("ListRedeemCodes: %v", err)
	}
	if list.Msg.GetTotal() != 1 || list.Msg.GetCodes()[0].GetRedeemedBy() != uid {
		t.Fatalf("redeemed list = %+v, want one code redeemed by %d", list.Msg, uid)
	}
	unused, err := env.billing.ListRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.ListRedeemCodesRequest{Status: "unused", Batch: "promo"}))
	if err != nil || unused.Msg.GetTotal() != 1 {
		t.Fatalf("unused list = %v / %d, want 1", err, unused.Msg.GetTotal())
	}
}

func TestRedeemCodeExpired(t *testing.T) {
	env := newExamTestEnv(t)
	ctxAdmin, _ := userCtx(t, env.db, "admin@b.com", model.RoleAdmin)
	ctx, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 0)

	if _, err := env.billing.CreateRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.CreateRedeemCodesRequest{Count: 1, AmountCents: 100, ExpiresAt: "yesterday"})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("bad expires_at = %v, want InvalidArgument", err)
	}
	if _, err := env.billing.CreateRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.CreateRedeemCodesRequest{Count: 1, AmountCents: 100, ExpiresAt: time.Now().Add(-time.Hour).Format(time.RFC3339)})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("past expires_at = %v, want InvalidArgument", err)
	}

	created, err := env.billing.CreateRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.CreateRedeemCodesRequest{Count: 1, AmountCents: 100, ExpiresAt: time.Now().Add(time.Hour).Format(time.RFC3339)}))
	if err != nil {
		t.Fatalf("CreateRedeemCodes: %v", err)
	}
	code := created.Msg.GetCodes()[0]
	// Expire it behind the service's back.
	past := time.Now().Add(-time.Minute)
	if err := env.db.Model(&model.RedeemCode{}).Where("id = ?", code.GetId()).Update("expires_at", past).Error; err != nil {
		t.Fatalf("expire code: %v", err)
	}

	if _, err := env.billing.RedeemCode(ctx, connect.NewRequest(&zerxv1.RedeemCodeRequest{Code: code.GetCode()})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("expired RedeemCode = %v, want FailedPrecondition", err)
	}
	if got := balance(t, env.db, uid); got != 0 {
		t.Fatalf("balance = %d, want 0", got)
	}
	expired, err := env.billing.ListRedeemCodes(ctxAdmin, connect.NewRequest(&zerxv1.ListRedeemCodesRequest{Status: "expired"}))
	if err != nil || expired.Msg.GetTotal() != 1 {
		t.Fatalf("expired list = %v / %d, want 1", err, expired.Msg.GetTotal())
	}
}

func TestRedeemCodeUnknown(t *testing.T) {
	env := newExamTestEnv(t)
	ctx, _ := userCtx(t, env.db, "a@b.com", model.RoleUser)

	if _, err := env.billing.RedeemCode(ctx, connect.NewRequest(&zerxv1.RedeemCodeRequest{Code: "NOPE-NOPE"})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unknown RedeemCode = %v, want NotFound", err)
	}
}

func TestAdjustBalanceNegative(t *testing.T) {
	env := newExamTestEnv(t)
	ctxAdmin, adminID := userCtx(t, env.db, "admin@b.com", model.RoleAdmin)
	_, uid := userCtx(t, env.db, "a@b.com", model.RoleUser)
	setBalance(t, env.db, uid, 0)

	if _, err := env.billing.AdjustBalance(ctxAdmin, connect.NewRequest(&zerxv1.AdjustBalanceRequest{UserId: uid, AmountCents: 0})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("zero adjust = %v, want InvalidArgument", err)
	}
	if _, err := env.billing.AdjustBalance(ctxAdmin, connect.NewRequest(&zerxv1.AdjustBalanceRequest{UserId: 424242, AmountCents: 10})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("unknown user adjust = %v, want NotFound", err)
	}

	resp, err := env.billing.AdjustBalance(ctxAdmin, connect.NewRequest(&zerxv1.AdjustBalanceRequest{UserId: uid, AmountCents: -50, Note: "penalty"}))
	if err != nil {
		t.Fatalf("AdjustBalance: %v", err)
	}
	if resp.Msg.GetBalanceCents() != -50 {
		t.Fatalf("balance = %d, want -50", resp.Msg.GetBalanceCents())
	}
	tx := resp.Msg.GetTransaction()
	if tx.GetKind() != model.TxKindAdjust || tx.GetOperatorId() != adminID || tx.GetAmountCents() != -50 || tx.GetNote() != "penalty" || tx.GetBalanceAfterCents() != -50 {
		t.Fatalf("transaction = %+v", tx)
	}
	if got := balance(t, env.db, uid); got != -50 {
		t.Fatalf("stored balance = %d, want -50", got)
	}

	all, err := env.billing.ListTransactions(ctxAdmin, connect.NewRequest(&zerxv1.ListTransactionsRequest{UserId: uid, Kind: model.TxKindAdjust}))
	if err != nil || all.Msg.GetTotal() != 1 {
		t.Fatalf("ListTransactions = %v / %d, want 1", err, all.Msg.GetTotal())
	}
}

func TestListTransactionsFiltersAndOverview(t *testing.T) {
	env := newExamTestEnv(t)
	ctxAdmin, adminID := userCtx(t, env.db, "admin@b.com", model.RoleAdmin)
	setBalance(t, env.db, adminID, 0)
	_, alice := userCtx(t, env.db, "alice@b.com", model.RoleUser)
	_, bob := userCtx(t, env.db, "bob@b.com", model.RoleUser)
	setBalance(t, env.db, alice, 0)
	setBalance(t, env.db, bob, 0)

	for _, a := range []struct {
		uid uint64
		amt int64
	}{{alice, 100}, {alice, -30}, {bob, 50}} {
		if _, err := env.billing.AdjustBalance(ctxAdmin, connect.NewRequest(&zerxv1.AdjustBalanceRequest{UserId: a.uid, AmountCents: a.amt, Note: "seed"})); err != nil {
			t.Fatalf("AdjustBalance(%d, %d): %v", a.uid, a.amt, err)
		}
	}

	byKeyword, err := env.billing.ListTransactions(ctxAdmin, connect.NewRequest(&zerxv1.ListTransactionsRequest{Keyword: "ALICE"}))
	if err != nil {
		t.Fatalf("ListTransactions keyword: %v", err)
	}
	if byKeyword.Msg.GetTotal() != 2 || byKeyword.Msg.GetIncomeCents() != 100 || byKeyword.Msg.GetExpenseCents() != 30 {
		t.Fatalf("keyword list = total %d income %d expense %d, want 2/100/30", byKeyword.Msg.GetTotal(), byKeyword.Msg.GetIncomeCents(), byKeyword.Msg.GetExpenseCents())
	}
	first := byKeyword.Msg.GetTransactions()[0]
	if first.GetUserEmail() != "alice@b.com" || first.GetOperatorEmail() != "admin@b.com" {
		t.Fatalf("identities = %q / %q, want alice@b.com / admin@b.com", first.GetUserEmail(), first.GetOperatorEmail())
	}

	future := time.Now().Add(time.Hour).Format(time.RFC3339)
	none, err := env.billing.ListTransactions(ctxAdmin, connect.NewRequest(&zerxv1.ListTransactionsRequest{StartAt: future}))
	if err != nil || none.Msg.GetTotal() != 0 || none.Msg.GetIncomeCents() != 0 {
		t.Fatalf("future-only list = %v / %+v, want empty", err, none.Msg)
	}
	all, err := env.billing.ListTransactions(ctxAdmin, connect.NewRequest(&zerxv1.ListTransactionsRequest{EndAt: future}))
	if err != nil || all.Msg.GetTotal() != 3 || all.Msg.GetIncomeCents() != 150 || all.Msg.GetExpenseCents() != 30 {
		t.Fatalf("all list = %v / total %d income %d expense %d, want 3/150/30", err, all.Msg.GetTotal(), all.Msg.GetIncomeCents(), all.Msg.GetExpenseCents())
	}

	ov, err := env.billing.GetBillingOverview(ctxAdmin, connect.NewRequest(&zerxv1.GetBillingOverviewRequest{}))
	if err != nil {
		t.Fatalf("GetBillingOverview: %v", err)
	}
	if ov.Msg.GetAdjustCents() != 120 || ov.Msg.GetTotalBalanceCents() != 120 || ov.Msg.GetAnalysisCents() != 0 || ov.Msg.GetRedeemCents() != 0 {
		t.Fatalf("overview = %+v, want adjust 120 balance 120", ov.Msg)
	}
}
