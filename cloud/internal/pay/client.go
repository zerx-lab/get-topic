package pay

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/zerx-lab/get-topic/internal/config"
)

const (
	createOrderPath = "/api/zerx.v1.PayGatewayService/CreateOrder"
	queryOrderPath  = "/api/zerx.v1.PayGatewayService/QueryOrder"

	// maxResponseBytes bounds how much of a gateway response body is read,
	// guarding against a misbehaving/compromised gateway streaming forever.
	maxResponseBytes = 1 << 20 // 1 MiB

	// nonceEntropyBytes: 8 bytes hex-encode to exactly 16 hex characters.
	nonceEntropyBytes = 8
)

// GatewayError wraps a non-2xx connect-style JSON error body ({code,
// message}) returned by the payment gateway.
type GatewayError struct {
	Code       string
	Message    string
	HTTPStatus int
}

func (e *GatewayError) Error() string {
	return fmt.Sprintf("pay gateway: %s (code=%s, http=%d)", e.Message, e.Code, e.HTTPStatus)
}

// Client calls the ops payment gateway (connectRPC-JSON over plain HTTP; see
// the package doc for the wire protocol).
type Client struct {
	cfg config.PayConfig
	hc  *http.Client
}

// New builds a Client bound to cfg. Callers should check Enabled before
// calling CreateOrder / QueryOrder; an unconfigured client still works (it
// simply fails every call) so callers never need a nil check.
func New(cfg config.PayConfig) *Client {
	return &Client{cfg: cfg, hc: &http.Client{Timeout: cfg.Timeout}}
}

// Enabled reports whether the gateway credentials are configured.
func (c *Client) Enabled() bool {
	return c.cfg.Enabled()
}

// CreateOrderInput is the request to open a new gateway order.
type CreateOrderInput struct {
	BizOrderNo  string
	Subject     string
	AmountCents int64
	Attach      string
}

// CreateOrderResult is the gateway's response to CreateOrder.
type CreateOrderResult struct {
	OutTradeNo  string
	BizOrderNo  string
	CodeURL     string
	Status      string
	AmountCents int64
}

// OrderInfo is the gateway's response to QueryOrder.
type OrderInfo struct {
	OutTradeNo      string
	BizOrderNo      string
	Status          string
	ProviderTradeNo string
	ProviderPayNo   string
	PaidAt          string
	AmountCents     int64
}

// CreateOrder opens a new order on the gateway. Calling it twice with the
// same BizOrderNo is idempotent on the gateway side (it returns the existing
// order), matching PaymentService's own reuse-within-window behavior.
func (c *Client) CreateOrder(ctx context.Context, in CreateOrderInput) (CreateOrderResult, error) {
	nonce, err := newNonce()
	if err != nil {
		return CreateOrderResult{}, fmt.Errorf("nonce: %w", err)
	}
	now := time.Now().Unix()
	params := map[string]string{
		"app_id":       c.cfg.AppID,
		"biz_order_no": in.BizOrderNo,
		"subject":      in.Subject,
		"amount":       strconv.FormatInt(in.AmountCents, 10),
		"attach":       in.Attach,
		"timestamp":    strconv.FormatInt(now, 10),
		"nonce":        nonce,
	}
	body := map[string]any{
		"app_id":       c.cfg.AppID,
		"biz_order_no": in.BizOrderNo,
		"subject":      in.Subject,
		"amount":       in.AmountCents,
		"attach":       in.Attach,
		"timestamp":    now,
		"nonce":        nonce,
		"sign":         Sign(params, c.cfg.AppSecret),
	}

	out, err := c.doRequest(ctx, createOrderPath, body)
	if err != nil {
		return CreateOrderResult{}, err
	}

	return CreateOrderResult{
		OutTradeNo:  str(out, "outTradeNo", "out_trade_no"),
		BizOrderNo:  str(out, "bizOrderNo", "biz_order_no"),
		CodeURL:     str(out, "codeUrl", "code_url"),
		Status:      str(out, "status"),
		AmountCents: num(out, "amount"),
	}, nil
}

// QueryOrder looks up an order's current status by biz_order_no.
func (c *Client) QueryOrder(ctx context.Context, bizOrderNo string) (OrderInfo, error) {
	nonce, err := newNonce()
	if err != nil {
		return OrderInfo{}, fmt.Errorf("nonce: %w", err)
	}
	now := time.Now().Unix()
	params := map[string]string{
		"app_id":       c.cfg.AppID,
		"biz_order_no": bizOrderNo,
		"timestamp":    strconv.FormatInt(now, 10),
		"nonce":        nonce,
	}
	body := map[string]any{
		"app_id":       c.cfg.AppID,
		"biz_order_no": bizOrderNo,
		"timestamp":    now,
		"nonce":        nonce,
		"sign":         Sign(params, c.cfg.AppSecret),
	}

	out, err := c.doRequest(ctx, queryOrderPath, body)
	if err != nil {
		return OrderInfo{}, err
	}

	return OrderInfo{
		OutTradeNo:      str(out, "outTradeNo", "out_trade_no"),
		BizOrderNo:      str(out, "bizOrderNo", "biz_order_no"),
		Status:          str(out, "status"),
		ProviderTradeNo: str(out, "providerTradeNo", "provider_trade_no"),
		ProviderPayNo:   str(out, "providerPayNo", "provider_pay_no"),
		PaidAt:          str(out, "paidAt", "paid_at"),
		AmountCents:     num(out, "amount"),
	}, nil
}

// doRequest POSTs body as JSON to path and decodes a 2xx response into a
// generic map (the gateway's field casing varies: lowerCamel per the connect
// JSON codec, but tolerated as snake_case too — see str/num below). A non-2xx
// response is parsed as a connect-style {code, message} error.
func (c *Client) doRequest(ctx context.Context, path string, body map[string]any) (map[string]any, error) {
	buf, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("marshal request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.cfg.GatewayURL, "/")+path, bytes.NewReader(buf))
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connect-Protocol-Version", "1")

	resp, err := c.hc.Do(req)
	if err != nil {
		return nil, fmt.Errorf("pay gateway request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return nil, fmt.Errorf("read response: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var ge struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(respBody, &ge)
		if ge.Message == "" {
			ge.Message = string(respBody)
		}
		return nil, &GatewayError{Code: ge.Code, Message: ge.Message, HTTPStatus: resp.StatusCode}
	}

	var out map[string]any
	if err := json.Unmarshal(respBody, &out); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	return out, nil
}

// str reads the first present string field among keys (lowerCamel and
// snake_case variants of the same field).
func str(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k].(string); ok {
			return v
		}
	}
	return ""
}

// num reads the first present numeric field among keys, accepting either a
// JSON number or a numeric string (some connect JSON encodings render int64
// as a string to avoid float64 precision loss).
func num(m map[string]any, keys ...string) int64 {
	for _, k := range keys {
		switch v := m[k].(type) {
		case float64:
			return int64(v)
		case string:
			if n, err := strconv.ParseInt(v, 10, 64); err == nil {
				return n
			}
		}
	}
	return 0
}

// newNonce generates a random 16-character lowercase hex nonce.
func newNonce() (string, error) {
	b := make([]byte, nonceEntropyBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
