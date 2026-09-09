package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/pay"
)

// fakeGateway spins up an httptest server acting as the ops pay gateway: it
// verifies the request signature against the same params CreateOrder/
// QueryOrder sign, and returns a canned response.
func fakeGateway(t *testing.T) *pay.Client {
	t.Helper()
	const appID, appSecret = "app1", "secret1"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, `{"code":"invalid","message":"bad body"}`, http.StatusBadRequest)
			return
		}
		params := map[string]string{}
		for _, k := range []string{"app_id", "biz_order_no", "subject", "nonce", "attach"} {
			if v, ok := body[k].(string); ok {
				params[k] = v
			}
		}
		if amt, ok := body["amount"].(float64); ok {
			params["amount"] = strconv.FormatInt(int64(amt), 10)
		}
		if ts, ok := body["timestamp"].(float64); ok {
			params["timestamp"] = strconv.FormatInt(int64(ts), 10)
		}
		sign, _ := body["sign"].(string)
		if !pay.Verify(params, appSecret, sign) {
			http.Error(w, `{"code":"unauthenticated","message":"bad sign"}`, http.StatusUnauthorized)
			return
		}

		bizOrderNo, _ := body["biz_order_no"].(string)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"outTradeNo": "OT-" + bizOrderNo,
			"bizOrderNo": bizOrderNo,
			"codeUrl":    "weixin://pay/" + bizOrderNo,
			"status":     "pending",
			"amount":     body["amount"],
		})
	}))
	t.Cleanup(srv.Close)

	return pay.New(config.PayConfig{GatewayURL: srv.URL, AppID: appID, AppSecret: appSecret, Timeout: 5 * time.Second})
}

// newPaymentTestEnv wires a PaymentService against a fresh in-memory DB and a
// fakeGateway (payments enabled).
func newPaymentTestEnv(t *testing.T) (*PaymentService, *gorm.DB) {
	t.Helper()
	db := newTestDB(t)
	cache := param.New(db)
	if err := cache.Load(context.Background()); err != nil {
		t.Fatalf("param.Load: %v", err)
	}

	return NewPaymentService(db, cache, fakeGateway(t)), db
}

func TestPlanCreateRejectsCreditNotGreaterThanPrice(t *testing.T) {
	svc, _ := newPaymentTestEnv(t)

	_, err := svc.CreatePlan(context.Background(), connect.NewRequest(&zerxv1.CreatePlanRequest{
		Name: "套餐A", PriceCents: 1000, CreditCents: 1000, Enabled: true,
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreatePlan credit==price = %v, want InvalidArgument", err)
	}

	_, err = svc.CreatePlan(context.Background(), connect.NewRequest(&zerxv1.CreatePlanRequest{
		Name: "套餐B", PriceCents: 1000, CreditCents: 900, Enabled: true,
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreatePlan credit<price = %v, want InvalidArgument", err)
	}
}

func TestPaymentCreateOrderForPlanReusesPendingWithinWindow(t *testing.T) {
	svc, db := newPaymentTestEnv(t)
	ctx, uid := userCtx(t, db, "buyer@x.com", model.RoleUser)

	plan := model.Plan{Name: "标准套餐", PriceCents: 1000, CreditCents: 1200, Enabled: true}
	if err := gorm.G[model.Plan](db).Create(context.Background(), &plan); err != nil {
		t.Fatalf("create plan: %v", err)
	}

	first, err := svc.CreatePaymentOrder(ctx, connect.NewRequest(&zerxv1.CreatePaymentOrderRequest{PlanId: plan.ID}))
	if err != nil {
		t.Fatalf("CreatePaymentOrder: %v", err)
	}
	if first.Msg.GetStatus() != model.PaymentStatusPending || first.Msg.GetCodeUrl() == "" {
		t.Fatalf("order = %+v, want pending with a code_url", first.Msg)
	}
	if first.Msg.GetAmountCents() != 1000 || first.Msg.GetCreditCents() != 1200 {
		t.Fatalf("order amounts = %+v, want plan price/credit", first.Msg)
	}

	second, err := svc.CreatePaymentOrder(ctx, connect.NewRequest(&zerxv1.CreatePaymentOrderRequest{PlanId: plan.ID}))
	if err != nil {
		t.Fatalf("CreatePaymentOrder second: %v", err)
	}
	if second.Msg.GetId() != first.Msg.GetId() {
		t.Fatalf("second order id = %d, want reuse of %d", second.Msg.GetId(), first.Msg.GetId())
	}

	var count int64
	if err := db.Model(&model.PaymentOrder{}).Where("user_id = ?", uid).Count(&count).Error; err != nil {
		t.Fatalf("count orders: %v", err)
	}
	if count != 1 {
		t.Fatalf("order count = %d, want 1 (reused instead of duplicated)", count)
	}
}

func TestPaymentMarkOrderPaidCreditsOnce(t *testing.T) {
	db := newTestDB(t)
	ctx, uid := userCtx(t, db, "payer@x.com", model.RoleUser)
	setBalance(t, db, uid, 0)

	order := model.PaymentOrder{
		UserID: uid, BizOrderNo: "GTTEST1", Subject: "余额充值 ¥10.00",
		AmountCents: 1000, CreditCents: 1000, Status: model.PaymentStatusPending,
	}
	if err := gorm.G[model.PaymentOrder](db).Create(context.Background(), &order); err != nil {
		t.Fatalf("create order: %v", err)
	}

	credited, err := MarkPaymentOrderPaid(ctx, db, order.ID, "OT1", "PT1", time.Now())
	if err != nil || !credited {
		t.Fatalf("MarkPaymentOrderPaid = credited=%v err=%v, want credited", credited, err)
	}
	if got := balance(t, db, uid); got != 1000 {
		t.Fatalf("balance = %d, want 1000", got)
	}

	// Replay (duplicate webhook / racing poll): must not double-credit.
	credited, err = MarkPaymentOrderPaid(ctx, db, order.ID, "OT1", "PT1", time.Now())
	if err != nil || credited {
		t.Fatalf("replay MarkPaymentOrderPaid = credited=%v err=%v, want not credited", credited, err)
	}
	if got := balance(t, db, uid); got != 1000 {
		t.Fatalf("balance after replay = %d, want 1000 (unchanged)", got)
	}

	ledger, err := gorm.G[model.BalanceTransaction](db).Where("user_id = ?", uid).Find(context.Background())
	if err != nil {
		t.Fatalf("ledger: %v", err)
	}
	if len(ledger) != 1 || ledger[0].Kind != model.TxKindPayment || ledger[0].AmountCents != 1000 || ledger[0].RefID != order.ID {
		t.Fatalf("ledger = %+v, want exactly one payment entry", ledger)
	}
}

func TestPaymentCreateOrderTopupBounds(t *testing.T) {
	svc, db := newPaymentTestEnv(t)
	ctx, _ := userCtx(t, db, "topup@x.com", model.RoleUser)

	if _, err := svc.CreatePaymentOrder(ctx, connect.NewRequest(&zerxv1.CreatePaymentOrderRequest{AmountCents: 50})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("below topup_min = %v, want FailedPrecondition", err)
	}

	if err := svc.param.Set(context.Background(), billingTopupEnabledKey, "false"); err != nil {
		t.Fatalf("disable topup: %v", err)
	}
	if _, err := svc.CreatePaymentOrder(ctx, connect.NewRequest(&zerxv1.CreatePaymentOrderRequest{AmountCents: 500})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("topup disabled = %v, want FailedPrecondition", err)
	}
}

func TestPaymentGetOrderNotYours(t *testing.T) {
	svc, db := newPaymentTestEnv(t)
	ctxOwner, _ := userCtx(t, db, "owner@x.com", model.RoleUser)
	ctxOther, _ := userCtx(t, db, "other@x.com", model.RoleUser)

	created, err := svc.CreatePaymentOrder(ctxOwner, connect.NewRequest(&zerxv1.CreatePaymentOrderRequest{AmountCents: 500}))
	if err != nil {
		t.Fatalf("CreatePaymentOrder: %v", err)
	}

	if _, err := svc.GetPaymentOrder(ctxOther, connect.NewRequest(&zerxv1.GetPaymentOrderRequest{Id: created.Msg.GetId()})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetPaymentOrder cross-user = %v, want NotFound", err)
	}

	// The owner can still read it.
	if _, err := svc.GetPaymentOrder(ctxOwner, connect.NewRequest(&zerxv1.GetPaymentOrderRequest{Id: created.Msg.GetId()})); err != nil {
		t.Fatalf("GetPaymentOrder owner = %v, want success", err)
	}
}
func TestPaymentCleanupOrdersDeletesOnlyNonPaid(t *testing.T) {
	svc, db := newPaymentTestEnv(t)
	_, uid := userCtx(t, db, "cleanup@x.com", model.RoleUser)

	paid := model.PaymentOrder{
		UserID: uid, BizOrderNo: "GTPAID1", Subject: "已支付",
		AmountCents: 1000, CreditCents: 1000, Status: model.PaymentStatusPaid,
	}
	pending := model.PaymentOrder{
		UserID: uid, BizOrderNo: "GTPEND1", Subject: "待支付",
		AmountCents: 500, CreditCents: 500, Status: model.PaymentStatusPending,
	}
	for _, o := range []*model.PaymentOrder{&paid, &pending} {
		if err := gorm.G[model.PaymentOrder](db).Create(context.Background(), o); err != nil {
			t.Fatalf("create order: %v", err)
		}
	}

	res, err := svc.CleanupPaymentOrders(context.Background(), connect.NewRequest(&zerxv1.CleanupPaymentOrdersRequest{}))
	if err != nil {
		t.Fatalf("CleanupPaymentOrders: %v", err)
	}
	if res.Msg.GetDeletedCount() != 1 {
		t.Fatalf("deleted_count = %d, want 1", res.Msg.GetDeletedCount())
	}

	remaining, err := gorm.G[model.PaymentOrder](db).Find(context.Background())
	if err != nil {
		t.Fatalf("list remaining: %v", err)
	}
	if len(remaining) != 1 || remaining[0].ID != paid.ID {
		t.Fatalf("remaining = %+v, want only the paid order", remaining)
	}
}
