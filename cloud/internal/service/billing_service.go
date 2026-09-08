package service

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/gen/go/zerx/v1/zerxv1connect"
	"github.com/zerx-lab/get-topic/internal/audit"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
)

// billingQuestionPriceKey is the system parameter holding the per-question
// analysis price in cents; admins change it on the /params page.
const billingQuestionPriceKey = "billing.question_price_cents"

// defaultQuestionPriceCents applies when the parameter is unset or invalid.
const defaultQuestionPriceCents = 10

// redeemCodeMaxAttempts bounds retries when a freshly generated code collides
// with an existing one.
const redeemCodeMaxAttempts = 3

// questionPriceCents resolves the per-question price: the parameter value
// when it parses as a non-negative integer, otherwise the default.
func questionPriceCents(cache *param.Cache) int64 {
	if cache == nil {
		return defaultQuestionPriceCents
	}
	raw, ok := cache.Get(billingQuestionPriceKey)
	if !ok || raw == "" {
		return defaultQuestionPriceCents
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v < 0 {
		return defaultQuestionPriceCents
	}

	return v
}

// BillingService implements zerxv1connect.BillingServiceHandler: wallet
// balance, ledger and redeem codes. GetMyWallet / ListMyTransactions /
// RedeemCode are self-serve; the rest are admin-side (Casbin).
type BillingService struct {
	db    *gorm.DB
	param *param.Cache
}

var _ zerxv1connect.BillingServiceHandler = (*BillingService)(nil)

// NewBillingService constructs the billing handler.
func NewBillingService(db *gorm.DB, cache *param.Cache) *BillingService {
	return &BillingService{db: db, param: cache}
}

// balanceOf reads a user's wallet balance inside db (a tx or the root
// handle); a missing user is NotFound.
func balanceOf(db *gorm.DB, userID uint64) (int64, error) {
	var balance int64
	res := db.Model(&model.User{}).Select("balance_cents").Where("id = ?", userID).Scan(&balance)
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, gorm.ErrRecordNotFound
	}

	return balance, nil
}

// credit adds amount to the user's balance inside tx and records the ledger
// entry, returning it with BalanceAfter filled in.
func credit(tx *gorm.DB, entry model.BalanceTransaction) (model.BalanceTransaction, error) {
	if err := tx.Model(&model.User{}).Where("id = ?", entry.UserID).Update("balance_cents", gorm.Expr("balance_cents + ?", entry.AmountCents)).Error; err != nil {
		return entry, err
	}
	after, err := balanceOf(tx, entry.UserID)
	if err != nil {
		return entry, err
	}
	entry.BalanceAfter = after
	if err := tx.Create(&entry).Error; err != nil {
		return entry, err
	}

	return entry, nil
}

func (s *BillingService) GetMyWallet(ctx context.Context, _ *connect.Request[zerxv1.GetMyWalletRequest]) (*connect.Response[zerxv1.GetMyWalletResponse], error) {
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	balance, err := balanceOf(s.db.WithContext(ctx), userID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("user not found"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	return connect.NewResponse(&zerxv1.GetMyWalletResponse{BalanceCents: balance, QuestionPriceCents: questionPriceCents(s.param)}), nil
}

func (s *BillingService) ListMyTransactions(ctx context.Context, req *connect.Request[zerxv1.ListMyTransactionsRequest]) (*connect.Response[zerxv1.ListTransactionsResponse], error) {
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}

	return s.listTransactions(ctx, req.Msg.GetPage(), userID, "")
}

func (s *BillingService) ListTransactions(ctx context.Context, req *connect.Request[zerxv1.ListTransactionsRequest]) (*connect.Response[zerxv1.ListTransactionsResponse], error) {
	return s.listTransactions(ctx, req.Msg.GetPage(), req.Msg.GetUserId(), req.Msg.GetKind())
}

func (s *BillingService) listTransactions(ctx context.Context, page *zerxv1.PageRequest, userID uint64, kind string) (*connect.Response[zerxv1.ListTransactionsResponse], error) {
	_, ps, offset := normalizePage(page.GetPage(), page.GetPageSize())
	apply := func() gorm.ChainInterface[model.BalanceTransaction] {
		q := gorm.G[model.BalanceTransaction](s.db).Where("1 = 1")
		if userID > 0 {
			q = q.Where("user_id = ?", userID)
		}
		if kind != "" {
			q = q.Where("kind = ?", kind)
		}
		return q
	}
	total, err := apply().Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	rows, err := apply().Order("id DESC").Limit(ps).Offset(offset).Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.BalanceTransaction, 0, len(rows))
	for _, t := range rows {
		out = append(out, toProtoTransaction(t))
	}

	return connect.NewResponse(&zerxv1.ListTransactionsResponse{Transactions: out, Total: total}), nil
}

func (s *BillingService) AdjustBalance(ctx context.Context, req *connect.Request[zerxv1.AdjustBalanceRequest]) (*connect.Response[zerxv1.AdjustBalanceResponse], error) {
	operatorID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	amount := req.Msg.GetAmountCents()
	if amount == 0 {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("amount_cents must not be 0"))
	}
	target := req.Msg.GetUserId()

	var entry model.BalanceTransaction
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, err := balanceOf(tx, target); err != nil {
			return err
		}
		var err error
		entry, err = credit(tx, model.BalanceTransaction{
			UserID:      target,
			AmountCents: amount,
			Kind:        model.TxKindAdjust,
			Note:        req.Msg.GetNote(),
			OperatorID:  operatorID,
		})

		return err
	})
	if errors.Is(txErr, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("user not found"))
	}
	if txErr != nil {
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"user_id": target, "amount_cents": amount, "balance_cents": entry.BalanceAfter, "note": entry.Note,
	}}))

	return connect.NewResponse(&zerxv1.AdjustBalanceResponse{BalanceCents: entry.BalanceAfter, Transaction: toProtoTransaction(entry)}), nil
}

func (s *BillingService) CreateRedeemCodes(ctx context.Context, req *connect.Request[zerxv1.CreateRedeemCodesRequest]) (*connect.Response[zerxv1.CreateRedeemCodesResponse], error) {
	operatorID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	var expiresAt *time.Time
	if raw := req.Msg.GetExpiresAt(); raw != "" {
		t, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expires_at must be RFC3339"))
		}
		if !t.After(time.Now()) {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("expires_at must be in the future"))
		}
		expiresAt = &t
	}

	count := int(req.Msg.GetCount())
	codes := make([]model.RedeemCode, 0, count)
	for range count {
		c := model.RedeemCode{
			AmountCents: req.Msg.GetAmountCents(),
			Batch:       req.Msg.GetBatch(),
			ExpiresAt:   expiresAt,
			CreatedBy:   operatorID,
		}
		var createErr error
		for range redeemCodeMaxAttempts {
			code, err := model.NewRedeemCode()
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			c.Code = code
			createErr = gorm.G[model.RedeemCode](s.db).Create(ctx, &c)
			if createErr == nil {
				break
			}
			if !isDuplicateKeyErr(createErr) {
				return nil, connect.NewError(connect.CodeInternal, createErr)
			}
		}
		if createErr != nil {
			return nil, connect.NewError(connect.CodeInternal, fmt.Errorf("generate unique redeem code: %w", createErr))
		}
		codes = append(codes, c)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"count": count, "amount_cents": req.Msg.GetAmountCents(), "batch": req.Msg.GetBatch(),
	}}))

	out := make([]*zerxv1.RedeemCode, 0, len(codes))
	for _, c := range codes {
		out = append(out, toProtoRedeemCode(c))
	}

	return connect.NewResponse(&zerxv1.CreateRedeemCodesResponse{Codes: out}), nil
}

func (s *BillingService) ListRedeemCodes(ctx context.Context, req *connect.Request[zerxv1.ListRedeemCodesRequest]) (*connect.Response[zerxv1.ListRedeemCodesResponse], error) {
	_, ps, offset := normalizePage(req.Msg.GetPage().GetPage(), req.Msg.GetPage().GetPageSize())
	now := time.Now()
	apply := func() gorm.ChainInterface[model.RedeemCode] {
		q := gorm.G[model.RedeemCode](s.db).Where("1 = 1")
		if b := req.Msg.GetBatch(); b != "" {
			q = q.Where("batch = ?", b)
		}
		switch req.Msg.GetStatus() {
		case "unused":
			q = q.Where("redeemed_by IS NULL AND (expires_at IS NULL OR expires_at > ?)", now)
		case "redeemed":
			q = q.Where("redeemed_by IS NOT NULL")
		case "expired":
			q = q.Where("redeemed_by IS NULL AND expires_at <= ?", now)
		}
		return q
	}
	total, err := apply().Count(ctx, "id")
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	rows, err := apply().Order("id DESC").Limit(ps).Offset(offset).Find(ctx)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*zerxv1.RedeemCode, 0, len(rows))
	for _, c := range rows {
		out = append(out, toProtoRedeemCode(c))
	}

	return connect.NewResponse(&zerxv1.ListRedeemCodesResponse{Codes: out, Total: total}), nil
}

// RedeemCode claims a voucher for the caller. The claim is a single
// conditional UPDATE so two concurrent redemptions of the same code cannot
// both succeed; when it affects no row the code is re-read to explain why.
func (s *BillingService) RedeemCode(ctx context.Context, req *connect.Request[zerxv1.RedeemCodeRequest]) (*connect.Response[zerxv1.RedeemCodeResponse], error) {
	userID, _, err := caller(ctx)
	if err != nil {
		return nil, err
	}
	code := model.NormalizeRedeemCode(req.Msg.GetCode())
	now := time.Now()

	var (
		voucher model.RedeemCode
		entry   model.BalanceTransaction
	)
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&model.RedeemCode{}).
			Where("code = ? AND redeemed_by IS NULL AND (expires_at IS NULL OR expires_at > ?)", code, now).
			Updates(map[string]any{"redeemed_by": userID, "redeemed_at": now})
		if res.Error != nil {
			return res.Error
		}
		if err := tx.Where("code = ?", code).First(&voucher).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return connect.NewError(connect.CodeNotFound, errors.New("兑换码不存在"))
			}
			return err
		}
		if res.RowsAffected == 0 {
			if voucher.RedeemedBy != nil {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New("兑换码已使用"))
			}
			return connect.NewError(connect.CodeFailedPrecondition, errors.New("兑换码已过期"))
		}
		var err error
		entry, err = credit(tx, model.BalanceTransaction{
			UserID:      userID,
			AmountCents: voucher.AmountCents,
			Kind:        model.TxKindRedeem,
			RefID:       voucher.ID,
			Note:        voucher.Code,
		})

		return err
	})
	if txErr != nil {
		var ce *connect.Error
		if errors.As(txErr, &ce) {
			return nil, ce
		}
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}

	audit.Record(ctx, auditJSON(map[string]any{"after": map[string]any{
		"redeem_code_id": voucher.ID, "amount_cents": voucher.AmountCents, "balance_cents": entry.BalanceAfter,
	}}))

	return connect.NewResponse(&zerxv1.RedeemCodeResponse{AmountCents: voucher.AmountCents, BalanceCents: entry.BalanceAfter}), nil
}
