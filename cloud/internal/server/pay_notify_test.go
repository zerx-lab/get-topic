package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/database"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/pay"
)

const payNotifyTestSecret = "notify-secret"

func newPayNotifyTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := database.Migrate(db, nil); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	return db
}

func createNotifyTestUser(t *testing.T, db *gorm.DB) uint64 {
	t.Helper()
	u := model.User{Email: strings.ToLower(t.Name()) + "@x.com", PasswordHash: "x"}
	if err := gorm.G[model.User](db).Create(context.Background(), &u); err != nil {
		t.Fatalf("create user: %v", err)
	}

	return u.ID
}

func createPendingOrder(t *testing.T, db *gorm.DB, userID uint64, amount int64) model.PaymentOrder {
	t.Helper()
	order := model.PaymentOrder{
		UserID: userID, BizOrderNo: "GTNOTIFY" + strings.ToUpper(t.Name()), Subject: "test order",
		AmountCents: amount, CreditCents: amount, Status: model.PaymentStatusPending,
	}
	if err := gorm.G[model.PaymentOrder](db).Create(context.Background(), &order); err != nil {
		t.Fatalf("create order: %v", err)
	}

	return order
}

// signedNotifyForm signs fields with secret and returns the full posted form
// (fields plus the computed "sign").
func signedNotifyForm(fields map[string]string, secret string) url.Values {
	form := url.Values{}
	for k, v := range fields {
		form.Set(k, v)
	}
	form.Set("sign", pay.Sign(fields, secret))

	return form
}

func postNotify(h http.HandlerFunc, form url.Values) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/pay/notify", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	return rec
}

func readBalance(t *testing.T, db *gorm.DB, userID uint64) int64 {
	t.Helper()
	var balance int64
	if err := db.Model(&model.User{}).Select("balance_cents").Where("id = ?", userID).Scan(&balance).Error; err != nil {
		t.Fatalf("read balance: %v", err)
	}

	return balance
}

func TestPayNotifyCreditsOnValidSignatureAndIsIdempotent(t *testing.T) {
	db := newPayNotifyTestDB(t)
	uid := createNotifyTestUser(t, db)
	order := createPendingOrder(t, db, uid, 1000)
	h := payNotifyHandler(payNotifyTestSecret, db, slog.Default())

	fields := map[string]string{
		"amount": "1000", "biz_order_no": order.BizOrderNo, "out_trade_no": "OT1",
		"provider_trade_no": "PT1", "status": "paid",
		"timestamp": strconv.FormatInt(time.Now().Unix(), 10), "nonce": "n1",
		"paid_at": time.Now().Format(time.RFC3339),
	}
	rec := postNotify(h, signedNotifyForm(fields, payNotifyTestSecret))
	if rec.Code != http.StatusOK {
		body, _ := io.ReadAll(rec.Body)
		t.Fatalf("status = %d, body = %s", rec.Code, body)
	}
	if !strings.Contains(rec.Body.String(), "success") {
		t.Fatalf("body = %q, want it to contain success", rec.Body.String())
	}
	if got := readBalance(t, db, uid); got != 1000 {
		t.Fatalf("balance = %d, want 1000", got)
	}

	// Duplicate callback (gateway retry) must not double-credit.
	rec2 := postNotify(h, signedNotifyForm(fields, payNotifyTestSecret))
	if rec2.Code != http.StatusOK {
		t.Fatalf("replay status = %d, want 200", rec2.Code)
	}
	if got := readBalance(t, db, uid); got != 1000 {
		t.Fatalf("balance after replay = %d, want 1000 (unchanged)", got)
	}
}

func TestPayNotifyRejectsBadSignature(t *testing.T) {
	db := newPayNotifyTestDB(t)
	uid := createNotifyTestUser(t, db)
	order := createPendingOrder(t, db, uid, 1000)
	h := payNotifyHandler(payNotifyTestSecret, db, slog.Default())

	fields := map[string]string{
		"amount": "1000", "biz_order_no": order.BizOrderNo, "status": "paid",
		"timestamp": strconv.FormatInt(time.Now().Unix(), 10), "nonce": "n1",
	}
	rec := postNotify(h, signedNotifyForm(fields, "wrong-secret"))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
	if got := readBalance(t, db, uid); got != 0 {
		t.Fatalf("balance = %d, want 0 (not credited)", got)
	}
}

func TestPayNotifyRejectsAmountMismatch(t *testing.T) {
	db := newPayNotifyTestDB(t)
	uid := createNotifyTestUser(t, db)
	order := createPendingOrder(t, db, uid, 1000)
	h := payNotifyHandler(payNotifyTestSecret, db, slog.Default())

	fields := map[string]string{
		"amount": "999", "biz_order_no": order.BizOrderNo, "status": "paid",
		"timestamp": strconv.FormatInt(time.Now().Unix(), 10), "nonce": "n1",
	}
	rec := postNotify(h, signedNotifyForm(fields, payNotifyTestSecret))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if got := readBalance(t, db, uid); got != 0 {
		t.Fatalf("balance = %d, want 0 (not credited)", got)
	}
}

func TestPayNotifyUnknownOrder(t *testing.T) {
	db := newPayNotifyTestDB(t)
	h := payNotifyHandler(payNotifyTestSecret, db, slog.Default())

	fields := map[string]string{
		"amount": "1000", "biz_order_no": "GTNOSUCHORDER", "status": "paid",
		"timestamp": strconv.FormatInt(time.Now().Unix(), 10), "nonce": "n1",
	}
	rec := postNotify(h, signedNotifyForm(fields, payNotifyTestSecret))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}

func TestPayNotifyDisabledWithoutSecret(t *testing.T) {
	db := newPayNotifyTestDB(t)
	h := payNotifyHandler("", db, slog.Default())

	rec := postNotify(h, url.Values{})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 when no secret is configured", rec.Code)
	}
}
