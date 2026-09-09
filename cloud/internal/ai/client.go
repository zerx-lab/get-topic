// Package ai holds the cloud-side model client and the page-analysis prompt /
// output parsing that used to live in the browser plugin. The plugin no
// longer carries AI credentials: every analysis goes through the platform's
// single configured provider (config.AIConfig).
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"strings"

	"github.com/zerx-lab/get-topic/internal/config"
)

// Client is a single non-streaming completion.
type Client interface {
	Complete(ctx context.Context, system, user string) (string, error)
}

// ErrNotConfigured is returned when BaseURL / APIKey / Model is empty.
var ErrNotConfigured = errors.New("ai not configured")

// Error is a non-2xx or malformed upstream response. Status is the HTTP
// status (0 for transport errors).
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string {
	if e.Status == 0 {
		return e.Message
	}

	return fmt.Sprintf("HTTP %d: %s", e.Status, e.Message)
}

// anthropicVersion is the Messages API version header value.
const anthropicVersion = "2023-06-01"

// anthropicJSONHint is appended to the system prompt because the Messages API
// has no JSON-mode parameter.
const anthropicJSONHint = "\n\n你必须只输出一个合法的 JSON 对象，不要输出其他任何文字。"

// maxErrorBody caps how much of an error response we read for the message.
const maxErrorBody = 64 << 10

// New returns a Client backed by net/http for cfg. cfg must have passed
// config.Validate (ExtraBody is parsed once here).
func New(cfg config.AIConfig) Client {
	extra, _ := cfg.ExtraBodyFields()
	dialect := ""
	if cfg.Format == config.AIFormatOpenAIChat {
		dialect = cfg.ResolveDialect()
	}
	if cfg.Reasoning == config.AIReasoningOff && thinkingOnlyModel.MatchString(cfg.Model) {
		slog.Warn("AI_REASONING=off has no effect on a thinking-only model", "model", cfg.Model)
	}

	return &httpClient{cfg: cfg, dialect: dialect, extra: extra, http: &http.Client{Timeout: cfg.Timeout}}
}

type httpClient struct {
	cfg     config.AIConfig
	dialect string
	extra   map[string]any
	http    *http.Client
}

// Complete mirrors the plugin's former utils/ai providers field-for-field.
func (c *httpClient) Complete(ctx context.Context, system, user string) (string, error) {
	if c.cfg.BaseURL == "" || c.cfg.APIKey == "" || c.cfg.Model == "" {
		return "", ErrNotConfigured
	}
	var (
		path    string
		payload map[string]any
		headers = map[string]string{"content-type": "application/json"}
	)
	switch c.cfg.Format {
	case config.AIFormatAnthropic:
		path = "/messages"
		headers["x-api-key"] = c.cfg.APIKey
		headers["anthropic-version"] = anthropicVersion
		payload = map[string]any{
			"model":       c.cfg.Model,
			"max_tokens":  c.cfg.MaxTokens,
			"temperature": 0,
			"system":      system + anthropicJSONHint,
			"messages":    []map[string]string{{"role": "user", "content": user}},
		}
		if t := anthropicThinking(c.cfg.Reasoning, c.cfg.MaxTokens); t != nil {
			// Extended thinking requires temperature 1.
			payload["thinking"] = t
			payload["temperature"] = 1
		}
	default:
		path = "/chat/completions"
		headers["authorization"] = "Bearer " + c.cfg.APIKey
		payload = map[string]any{
			"model":           c.cfg.Model,
			"max_tokens":      c.cfg.MaxTokens,
			"temperature":     0,
			"response_format": map[string]string{"type": "json_object"},
			"messages": []map[string]string{
				{"role": "system", "content": system},
				{"role": "user", "content": user},
			},
		}
		maps.Copy(payload, reasoningFields(c.dialect, c.cfg.Reasoning, c.cfg.Model))
	}
	maps.Copy(payload, c.extra)
	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.cfg.BaseURL, "/")+path, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}

		return "", &Error{Message: err.Error()}
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return "", &Error{Status: res.StatusCode, Message: upstreamMessage(res)}
	}
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}

		return "", &Error{Message: err.Error()}
	}
	if c.cfg.Format == config.AIFormatAnthropic {
		return parseAnthropic(raw)
	}

	return parseOpenAIChat(raw)
}

// upstreamMessage extracts {error:{message}} or {error:"..."} from a non-2xx
// body, falling back to "HTTP <status>".
func upstreamMessage(res *http.Response) string {
	raw, _ := io.ReadAll(io.LimitReader(res.Body, maxErrorBody))
	var envelope struct {
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(raw, &envelope) == nil && len(envelope.Error) > 0 {
		var obj struct {
			Message string `json:"message"`
		}
		if json.Unmarshal(envelope.Error, &obj) == nil && obj.Message != "" {
			return obj.Message
		}
		var s string
		if json.Unmarshal(envelope.Error, &s) == nil && s != "" {
			return s
		}
	}

	return "HTTP " + fmt.Sprint(res.StatusCode)
}

func parseOpenAIChat(raw []byte) (string, error) {
	var out struct {
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Content *string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			CompletionTokens int `json:"completion_tokens"`
			Details          struct {
				ReasoningTokens int `json:"reasoning_tokens"`
			} `json:"completion_tokens_details"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", &Error{Message: "响应格式不符合 Chat Completions API"}
	}
	if len(out.Choices) == 0 {
		return "", &Error{Message: "响应中没有文本内容"}
	}
	ch := out.Choices[0]
	if ch.Message.Content == nil || *ch.Message.Content == "" {
		// Thinking that exhausts max_tokens yields an empty answer; surface the
		// budget so the log says "raise AI_MAX_TOKENS / turn off AI_REASONING".
		return "", &Error{Message: fmt.Sprintf("响应中没有文本内容 (finish_reason=%s, completion_tokens=%d, reasoning_tokens=%d)",
			ch.FinishReason, out.Usage.CompletionTokens, out.Usage.Details.ReasoningTokens)}
	}

	return *ch.Message.Content, nil
}

func parseAnthropic(raw []byte) (string, error) {
	var out struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", &Error{Message: "响应格式不符合 Messages API"}
	}
	var b strings.Builder
	for _, block := range out.Content {
		if block.Type == "text" {
			b.WriteString(block.Text)
		}
	}
	if b.Len() == 0 {
		return "", &Error{Message: "响应中没有文本内容"}
	}

	return b.String(), nil
}
