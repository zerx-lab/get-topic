package pay

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/zerx-lab/get-topic/internal/config"
)

// newTestClient spins up an httptest gateway serving handler and returns a
// Client pointed at it.
func newTestClient(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	return New(config.PayConfig{GatewayURL: srv.URL, AppID: "app1", AppSecret: "sec1", Timeout: 5 * time.Second})
}

func TestPayCreateOrderSignsAndParsesSuccess(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != createOrderPath {
			t.Fatalf("path = %s, want %s", r.URL.Path, createOrderPath)
		}
		if r.Header.Get("Connect-Protocol-Version") != "1" {
			t.Fatal("missing Connect-Protocol-Version header")
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		params := map[string]string{
			"app_id":       body["app_id"].(string),
			"biz_order_no": body["biz_order_no"].(string),
			"subject":      body["subject"].(string),
			"amount":       strconv.FormatInt(int64(body["amount"].(float64)), 10),
			"attach":       body["attach"].(string),
			"timestamp":    strconv.FormatInt(int64(body["timestamp"].(float64)), 10),
			"nonce":        body["nonce"].(string),
		}
		want := Sign(params, "sec1")
		if body["sign"] != want {
			t.Fatalf("sign mismatch: got %v, want %s", body["sign"], want)
		}

		_ = json.NewEncoder(w).Encode(map[string]any{
			"outTradeNo": "OT1",
			"bizOrderNo": body["biz_order_no"],
			"codeUrl":    "weixin://pay/1",
			"status":     "pending",
			"amount":     body["amount"],
		})
	})

	res, err := c.CreateOrder(context.Background(), CreateOrderInput{
		BizOrderNo: "B1", Subject: "test order", AmountCents: 1000, Attach: "42",
	})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	if res.OutTradeNo != "OT1" || res.BizOrderNo != "B1" || res.CodeURL != "weixin://pay/1" || res.AmountCents != 1000 {
		t.Fatalf("CreateOrder result = %+v, unexpected", res)
	}
}

// TestPayCreateOrderAcceptsSnakeCaseResponse guards the field-name tolerance:
// the gateway may render its JSON as snake_case instead of lowerCamel.
func TestPayCreateOrderAcceptsSnakeCaseResponse(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"out_trade_no": "OT2",
			"biz_order_no": "B2",
			"code_url":     "weixin://pay/2",
			"status":       "pending",
			"amount":       500,
		})
	})

	res, err := c.CreateOrder(context.Background(), CreateOrderInput{BizOrderNo: "B2", Subject: "t", AmountCents: 500})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	if res.OutTradeNo != "OT2" || res.CodeURL != "weixin://pay/2" {
		t.Fatalf("CreateOrder result = %+v, want snake_case fields parsed", res)
	}
}

func TestPayCreateOrderMapsGatewayError(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"code": "invalid_argument", "message": "amount too small"})
	})

	_, err := c.CreateOrder(context.Background(), CreateOrderInput{BizOrderNo: "B1", Subject: "t", AmountCents: 1})
	var ge *GatewayError
	if !errors.As(err, &ge) {
		t.Fatalf("err = %v, want *GatewayError", err)
	}
	if ge.Code != "invalid_argument" || ge.Message != "amount too small" || ge.HTTPStatus != http.StatusBadRequest {
		t.Fatalf("GatewayError = %+v, unexpected", ge)
	}
}

func TestPayQueryOrderSignsWithoutSubjectOrAmount(t *testing.T) {
	c := newTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != queryOrderPath {
			t.Fatalf("path = %s, want %s", r.URL.Path, queryOrderPath)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		params := map[string]string{
			"app_id":       body["app_id"].(string),
			"biz_order_no": body["biz_order_no"].(string),
			"timestamp":    strconv.FormatInt(int64(body["timestamp"].(float64)), 10),
			"nonce":        body["nonce"].(string),
		}
		want := Sign(params, "sec1")
		if body["sign"] != want {
			t.Fatalf("sign mismatch: got %v, want %s", body["sign"], want)
		}

		_ = json.NewEncoder(w).Encode(map[string]any{
			"outTradeNo":      "OT9",
			"bizOrderNo":      body["biz_order_no"],
			"status":          "paid",
			"providerTradeNo": "PT9",
			"amount":          200,
			"paidAt":          "2024-01-01T00:00:00Z",
		})
	})

	info, err := c.QueryOrder(context.Background(), "B9")
	if err != nil {
		t.Fatalf("QueryOrder: %v", err)
	}
	if info.Status != "paid" || info.ProviderTradeNo != "PT9" || info.AmountCents != 200 || info.PaidAt != "2024-01-01T00:00:00Z" {
		t.Fatalf("QueryOrder result = %+v, unexpected", info)
	}
}
