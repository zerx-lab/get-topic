package server

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/pay"
	"github.com/zerx-lab/get-topic/internal/service"
)

// payNotifyMaxBytes bounds the callback body (a small urlencoded form).
const payNotifyMaxBytes = 64 << 10 // 64 KiB

// payNotifyTimestampSkew is the allowed clock drift for the gateway's signed
// callback, matching the gateway's own ±300s tolerance.
const payNotifyTimestampSkew = 300 * time.Second

// payNotifyHandler verifies and applies the ops payment gateway's webhook
// (POST /api/pay/notify, application/x-www-form-urlencoded, HMAC-signed —
// see internal/pay.Verify). It is mounted on the bare root mux rather than
// the connectRPC api mux because the gateway never sends a JWT; the
// signature itself is the request's authentication, matching the pattern of
// uploadHandler/exportHandler for non-connectRPC endpoints. secret == ""
// (gateway not configured) 404s so an unconfigured deployment doesn't expose
// a working-looking but unusable endpoint.
func payNotifyHandler(secret string, db *gorm.DB, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if secret == "" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		r.Body = http.MaxBytesReader(w, r.Body, payNotifyMaxBytes)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "invalid form", http.StatusBadRequest)
			return
		}

		params := make(map[string]string, len(r.PostForm))
		for k := range r.PostForm {
			params[k] = r.PostForm.Get(k)
		}

		if !pay.Verify(params, secret, params["sign"]) {
			http.Error(w, "invalid sign", http.StatusUnauthorized)
			return
		}

		ts, err := strconv.ParseInt(params["timestamp"], 10, 64)
		if err != nil || time.Since(time.Unix(ts, 0)).Abs() > payNotifyTimestampSkew {
			http.Error(w, "stale timestamp", http.StatusUnauthorized)
			return
		}

		// Anything other than "paid" (e.g. a status probe) is acknowledged but
		// ignored: the gateway only ever calls back once an order is paid.
		if params["status"] != "paid" {
			writeNotifySuccess(w)
			return
		}

		bizOrderNo := params["biz_order_no"]
		order, err := gorm.G[model.PaymentOrder](db).Where("biz_order_no = ?", bizOrderNo).First(r.Context())
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				http.Error(w, "order not found", http.StatusNotFound)
				return
			}
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		amount, _ := strconv.ParseInt(params["amount"], 10, 64)
		if amount != order.AmountCents {
			logger.Warn("pay notify amount mismatch", "biz_order_no", bizOrderNo, "want", order.AmountCents, "got", amount)
			http.Error(w, "amount mismatch", http.StatusBadRequest)
			return
		}

		paidAt := time.Now()
		if t, perr := time.Parse(time.RFC3339, params["paid_at"]); perr == nil {
			paidAt = t
		}

		if _, err := service.MarkPaymentOrderPaid(r.Context(), db, order.ID, params["out_trade_no"], params["provider_trade_no"], paidAt); err != nil {
			logger.Error("mark payment order paid", "biz_order_no", bizOrderNo, "error", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		writeNotifySuccess(w)
	}
}

// writeNotifySuccess writes the 200 + body-contains-"success" response the
// gateway requires to stop retrying.
func writeNotifySuccess(w http.ResponseWriter) {
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("success"))
}
