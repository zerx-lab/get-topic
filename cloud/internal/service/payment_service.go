package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/pay"
)

// System parameter keys governing ad-hoc top-up (plan purchases have no
// parameters — a Plan row is the source of truth for its own price).
const (
	billingTopupEnabledKey  = "billing.topup_enabled"
	billingTopupMinCentsKey = "billing.topup_min_cents"
	billingTopupMaxCentsKey = "billing.topup_max_cents"
)

// Defaults applied when the corresponding parameter is unset or invalid.
const (
	defaultTopupEnabled  = true
	defaultTopupMinCents = 100
	defaultTopupMaxCents = 50000
)

// paymentOrderReuseWindow: a pending order for the exact same purchase
// created within this window is returned as-is instead of opening a second
// gateway order (guards against double-click / a re-rendered pay page).
const paymentOrderReuseWindow = 10 * time.Minute

func topupEnabled(cache *param.Cache) bool {
	if cache == nil {
		return defaultTopupEnabled
	}
	raw, ok := cache.Get(billingTopupEnabledKey)
	if !ok || raw == "" {
		return defaultTopupEnabled
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return defaultTopupEnabled
	}

	return v
}

func topupMinCents(cache *param.Cache) int64 {
	if cache == nil {
		return defaultTopupMinCents
	}
	raw, ok := cache.Get(billingTopupMinCentsKey)
	if !ok || raw == "" {
		return defaultTopupMinCents
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return defaultTopupMinCents
	}

	return v
}

func topupMaxCents(cache *param.Cache) int64 {
	if cache == nil {
		return defaultTopupMaxCents
	}
	raw, ok := cache.Get(billingTopupMaxCentsKey)
	if !ok || raw == "" {
		return defaultTopupMaxCents
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return defaultTopupMaxCents
	}

	return v
}

// formatYuan renders cents as a "元.分" decimal string (e.g. 1050 -> "10.50").
func formatYuan(cents int64) string {
	return fmt.Sprintf("%d.%02d", cents/100, cents%100)
}

// PaymentService implements zerxv1connect.PaymentServiceHandler: public
// pricing, plan CRUD (admin), and online top-up / plan purchase against the
// ops payment gateway. GetPricing is public; CreatePaymentOrder /
// GetPaymentOrder are self-serve with ownership enforced in-handler; the rest
// are admin-side (Casbin).
type PaymentService struct {
	db      *gorm.DB
	param   *param.Cache
	gateway *pay.Client
}

var _ zerxv1connect.PaymentServiceHandler = (*PaymentService)(nil)

// NewPaymentService constructs the payment handler.
func NewPaymentService(db *gorm.DB, cache *param.Cache, gateway *pay.Client) *PaymentService {
	return &PaymentService{db: db, param: cache, gateway: gateway}
}

// pricing builds the current public pricing snapshot.
func (s *PaymentService) pricing(ctx context.Context) (*zerxv1.GetPricingResponse, error) {
	plans, err := gorm.G[model.Plan](s.db).Where("enabled = ?", true).Order("sort asc, id asc").Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.Plan, 0, len(plans))
	for i := range plans {
		out = append(out, toProtoPlan(plans[i]))
	}

	return &zerxv1.GetPricingResponse{
		QuestionPriceCents: questionPriceCents(s.param),
		TopupEnabled:       topupEnabled(s.param),
		TopupMinCents:      topupMinCents(s.param),
		TopupMaxCents:      topupMaxCents(s.param),
		PaymentEnabled:     s.gateway.Enabled(),
		Plans:              out,
	}, nil
}

func (s *PaymentService) GetPricing(ctx context.Context, _ *connect.Request[zerxv1.GetPricingRequest]) (*connect.Response[zerxv1.GetPricingResponse], error) {
	resp, err := s.pricing(ctx)
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(resp), nil
}

func (s *PaymentService) UpdatePricing(ctx context.Context, req *connect.Request[zerxv1.UpdatePricingRequest]) (*connect.Response[zerxv1.GetPricingResponse], error) {
	sets := map[string]string{
		billingQuestionPriceKey: strconv.FormatInt(req.Msg.GetQuestionPriceCents(), 10),
		billingTopupEnabledKey:  strconv.FormatBool(req.Msg.GetTopupEnabled()),
		billingTopupMinCentsKey: strconv.FormatInt(req.Msg.GetTopupMinCents(), 10),
		billingTopupMaxCentsKey: strconv.FormatInt(req.Msg.GetTopupMaxCents(), 10),
	}
	for key, val := range sets {
		if err := s.param.Set(ctx, key, val); err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": sets}))

	resp, err := s.pricing(ctx)
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(resp), nil
}

func (s *PaymentService) ListPlans(ctx context.Context, _ *connect.Request[zerxv1.ListPlansRequest]) (*connect.Response[zerxv1.ListPlansResponse], error) {
	plans, err := gorm.G[model.Plan](s.db).Order("sort asc, id asc").Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.Plan, 0, len(plans))
	for i := range plans {
		out = append(out, toProtoPlan(plans[i]))
	}

	return connect.NewResponse(&zerxv1.ListPlansResponse{Plans: out}), nil
}

// planCreditGtPrice re-validates credit_cents > price_cents: protovalidate's
// CEL check only runs on the connectRPC path, not on direct handler calls
// (as tests do), so the invariant is enforced here too.
func planCreditGtPrice(price, credit int64) error {
	if credit <= price {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("到账金额必须大于实付金额,否则不如按量付费"))
	}

	return nil
}

func (s *PaymentService) CreatePlan(ctx context.Context, req *connect.Request[zerxv1.CreatePlanRequest]) (*connect.Response[zerxv1.Plan], error) {
	if err := planCreditGtPrice(req.Msg.GetPriceCents(), req.Msg.GetCreditCents()); err != nil {
		return nil, err
	}
	plan := model.Plan{
		Name:        req.Msg.GetName(),
		Description: req.Msg.GetDescription(),
		PriceCents:  req.Msg.GetPriceCents(),
		CreditCents: req.Msg.GetCreditCents(),
		Sort:        req.Msg.GetSort(),
		Enabled:     req.Msg.GetEnabled(),
	}
	if err := gorm.G[model.Plan](s.db).Create(ctx, &plan); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"id": plan.ID, "name": plan.Name, "price_cents": plan.PriceCents, "credit_cents": plan.CreditCents,
	}}))

	return connect.NewResponse(toProtoPlan(plan)), nil
}

func (s *PaymentService) UpdatePlan(ctx context.Context, req *connect.Request[zerxv1.UpdatePlanRequest]) (*connect.Response[zerxv1.Plan], error) {
	if err := planCreditGtPrice(req.Msg.GetPriceCents(), req.Msg.GetCreditCents()); err != nil {
		return nil, err
	}
	id := req.Msg.GetId()
	old, err := gorm.G[model.Plan](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("套餐不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	updates := map[string]any{
		"name":         req.Msg.GetName(),
		"description":  req.Msg.GetDescription(),
		"price_cents":  req.Msg.GetPriceCents(),
		"credit_cents": req.Msg.GetCreditCents(),
		"sort":         req.Msg.GetSort(),
		"enabled":      req.Msg.GetEnabled(),
	}
	if err := s.db.WithContext(ctx).Model(&model.Plan{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	plan, err := gorm.G[model.Plan](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{
		"before": map[string]any{"id": old.ID, "name": old.Name, "price_cents": old.PriceCents, "credit_cents": old.CreditCents, "enabled": old.Enabled},
		"after":  map[string]any{"id": plan.ID, "name": plan.Name, "price_cents": plan.PriceCents, "credit_cents": plan.CreditCents, "enabled": plan.Enabled},
	}))

	return connect.NewResponse(toProtoPlan(plan)), nil
}

func (s *PaymentService) DeletePlan(ctx context.Context, req *connect.Request[zerxv1.DeletePlanRequest]) (*connect.Response[zerxv1.DeletePlanResponse], error) {
	id := req.Msg.GetId()
	old, err := gorm.G[model.Plan](s.db).Where("id = ?", id).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("套餐不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if _, err := gorm.G[model.Plan](s.db).Where("id = ?", id).Delete(ctx); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"before": map[string]any{"id": old.ID, "name": old.Name}}))

	return connect.NewResponse(&zerxv1.DeletePlanResponse{}), nil
}

// CreatePaymentOrder opens (or reuses) a pending order for either a plan
// purchase (plan_id > 0) or an ad-hoc top-up (amount_cents, credited 1:1).
func (s *PaymentService) CreatePaymentOrder(ctx context.Context, req *connect.Request[zerxv1.CreatePaymentOrderRequest]) (*connect.Response[zerxv1.PaymentOrder], error) {
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	if !s.gateway.Enabled() {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("云端未配置支付网关"))
	}

	var (
		planID      uint64
		planName    string
		amountCents int64
		creditCents int64
		subject     string
	)
	if pid := req.Msg.GetPlanId(); pid > 0 {
		plan, err := gorm.G[model.Plan](s.db).Where("id = ? AND enabled = ?", pid, true).First(ctx)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("套餐不存在或已禁用"))
			}
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		planID = plan.ID
		planName = plan.Name
		amountCents = plan.PriceCents
		creditCents = plan.CreditCents
		subject = plan.Name
	} else {
		if !topupEnabled(s.param) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("按量充值已关闭"))
		}
		amount := req.Msg.GetAmountCents()
		min, max := topupMinCents(s.param), topupMaxCents(s.param)
		if amount < min || amount > max {
			return nil, connect.NewError(connect.CodeFailedPrecondition,
				fmt.Errorf("充值金额须在 ¥%s ~ ¥%s 之间", formatYuan(min), formatYuan(max)))
		}
		amountCents = amount
		creditCents = amount
		subject = fmt.Sprintf("余额充值 ¥%s", formatYuan(amount))
	}

	// Reuse a still-fresh pending order for the exact same purchase instead of
	// hitting the gateway again (double-click / a re-rendered pay page).
	cutoff := time.Now().Add(-paymentOrderReuseWindow)
	existing, err := gorm.G[model.PaymentOrder](s.db).
		Where("user_id = ? AND status = ? AND plan_id = ? AND amount_cents = ? AND credit_cents = ? AND created_at >= ? AND code_url <> ?",
			userID, model.PaymentStatusPending, planID, amountCents, creditCents, cutoff, "").
		Order("id DESC").First(ctx)
	if err == nil {
		return connect.NewResponse(toProtoPaymentOrder(existing)), nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	bizOrderNo, err := model.NewBizOrderNo()
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	order := model.PaymentOrder{
		UserID:      userID,
		BizOrderNo:  bizOrderNo,
		PlanID:      planID,
		PlanName:    planName,
		Subject:     subject,
		AmountCents: amountCents,
		CreditCents: creditCents,
		Status:      model.PaymentStatusPending,
	}
	if err := gorm.G[model.PaymentOrder](s.db).Create(ctx, &order); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	result, err := s.gateway.CreateOrder(ctx, pay.CreateOrderInput{
		BizOrderNo:  bizOrderNo,
		Subject:     subject,
		AmountCents: amountCents,
		Attach:      strconv.FormatUint(userID, 10),
	})
	if err != nil {
		if _, delErr := gorm.G[model.PaymentOrder](s.db).Where("id = ?", order.ID).Delete(ctx); delErr != nil {
			slog.Warn("cleanup failed payment order", "id", order.ID, "error", delErr)
		}
		return nil, connect.NewError(connect.CodeUnavailable, fmt.Errorf("支付网关暂不可用:%w", err))
	}

	if err := s.db.WithContext(ctx).Model(&model.PaymentOrder{}).Where("id = ?", order.ID).
		Updates(map[string]any{"out_trade_no": result.OutTradeNo, "code_url": result.CodeURL}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	order.OutTradeNo = result.OutTradeNo
	order.CodeURL = result.CodeURL

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"id": order.ID, "biz_order_no": order.BizOrderNo, "plan_id": planID, "amount_cents": amountCents, "credit_cents": creditCents,
	}}))

	return connect.NewResponse(toProtoPaymentOrder(order)), nil
}

// GetPaymentOrder returns a caller-owned order (admins may read any). A still
// pending order is opportunistically polled against the gateway so a slow or
// dropped webhook doesn't leave the buyer staring at a stale QR code; polling
// failures are logged and never fail the request.
func (s *PaymentService) GetPaymentOrder(ctx context.Context, req *connect.Request[zerxv1.GetPaymentOrderRequest]) (*connect.Response[zerxv1.PaymentOrder], error) {
	userID, admin, err := caller(ctx)
	if err != nil {
		return nil, err
	}

	q := gorm.G[model.PaymentOrder](s.db).Where("id = ?", req.Msg.GetId())
	if !admin {
		q = q.Where("user_id = ?", userID)
	}
	order, err := q.First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("订单不存在"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	if order.Status == model.PaymentStatusPending && s.gateway.Enabled() {
		info, qerr := s.gateway.QueryOrder(ctx, order.BizOrderNo)
		if qerr != nil {
			slog.Warn("query payment order", "biz_order_no", order.BizOrderNo, "error", qerr)
		} else if info.Status == "paid" {
			paidAt := time.Now()
			if t, perr := time.Parse(time.RFC3339, info.PaidAt); perr == nil {
				paidAt = t
			}
			if _, merr := MarkPaymentOrderPaid(ctx, s.db, order.ID, info.OutTradeNo, info.ProviderTradeNo, paidAt); merr != nil {
				slog.Warn("mark payment order paid", "id", order.ID, "error", merr)
			} else if reloaded, rerr := gorm.G[model.PaymentOrder](s.db).Where("id = ?", order.ID).First(ctx); rerr == nil {
				order = reloaded
			}
		}
	}

	return connect.NewResponse(toProtoPaymentOrder(order)), nil
}

// ListPaymentOrders is the admin listing: keyword matches the order number or
// the buyer's name/email, optionally narrowed by status.
func (s *PaymentService) ListPaymentOrders(ctx context.Context, req *connect.Request[zerxv1.ListPaymentOrdersRequest]) (*connect.Response[zerxv1.ListPaymentOrdersResponse], error) {
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())
	db := s.db.WithContext(ctx)

	scope := func() *gorm.DB {
		q := db.Model(&model.PaymentOrder{})
		if kw := req.Msg.GetKeyword(); kw != "" {
			like := "%" + kw + "%"
			q = q.Where("biz_order_no LIKE ? OR user_id IN (?)", like,
				db.Unscoped().Model(&model.User{}).Select("id").Where("name LIKE ? OR email LIKE ?", like, like))
		}
		if status := req.Msg.GetStatus(); status != "" {
			q = q.Where("status = ?", status)
		}
		return q
	}

	var total int64
	if err := scope().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.PaymentOrder
	if err := scope().Order("id DESC").Limit(ps).Offset(offset).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	ids := make([]uint64, 0, len(rows))
	for i := range rows {
		ids = append(ids, rows[i].UserID)
	}
	users, err := usersByID(ctx, s.db, ids)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := make([]*zerxv1.PaymentOrder, 0, len(rows))
	for i := range rows {
		po := toProtoPaymentOrder(rows[i])
		u := users[rows[i].UserID]
		po.UserName, po.UserEmail = u.Name, u.Email
		out = append(out, po)
	}

	return connect.NewResponse(&zerxv1.ListPaymentOrdersResponse{Orders: out, Total: total}), nil
}

// CleanupPaymentOrders deletes every order not in the paid state (pending, or
// any other non-terminal status left over from earlier runs). Paid orders are
// the billing ledger's source of truth and are never touched.
func (s *PaymentService) CleanupPaymentOrders(ctx context.Context, _ *connect.Request[zerxv1.CleanupPaymentOrdersRequest]) (*connect.Response[zerxv1.CleanupPaymentOrdersResponse], error) {
	res, err := gorm.G[model.PaymentOrder](s.db).Where("status <> ?", model.PaymentStatusPaid).Delete(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	audit.Record(ctx, auditJSON(map[string]any{"deleted_count": res}))

	return connect.NewResponse(&zerxv1.CleanupPaymentOrdersResponse{DeletedCount: int64(res)}), nil
}

// MarkPaymentOrderPaid transitions a pending order to paid and credits the
// buyer's wallet, exactly once. The pending -> paid transition is a single
// conditional UPDATE (status='pending' guard); RowsAffected==0 means the
// order was already paid (or does not exist), so a racing duplicate gateway
// notification or a concurrent poll can never double-credit. Exported for
// server.payNotifyHandler, the ops gateway's bare-HTTP webhook.
func MarkPaymentOrderPaid(ctx context.Context, db *gorm.DB, orderID uint64, outTradeNo, providerTradeNo string, paidAt time.Time) (credited bool, err error) {
	txErr := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{
			"status":            model.PaymentStatusPaid,
			"paid_at":           paidAt,
			"provider_trade_no": providerTradeNo,
		}
		if outTradeNo != "" {
			updates["out_trade_no"] = outTradeNo
		}
		res := tx.Model(&model.PaymentOrder{}).Where("id = ? AND status = ?", orderID, model.PaymentStatusPending).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return nil // already paid (or missing): idempotent no-op
		}

		order, err := gorm.G[model.PaymentOrder](tx).Where("id = ?", orderID).First(ctx)
		if err != nil {
			return err
		}
		if _, err := credit(tx, model.BalanceTransaction{
			UserID:      order.UserID,
			AmountCents: order.CreditCents,
			Kind:        model.TxKindPayment,
			RefID:       order.ID,
			Note:        order.Subject,
		}); err != nil {
			return err
		}
		credited = true

		return nil
	})
	if txErr != nil {
		return false, txErr
	}

	return credited, nil
}
