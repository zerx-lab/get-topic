package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/zerx-lab/get-topic/internal/config"
)

type captured struct {
	path   string
	header http.Header
	body   map[string]any
}

func serve(t *testing.T, status int, response string) (*httptest.Server, *captured) {
	t.Helper()
	got := &captured{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path = r.URL.Path
		got.header = r.Header.Clone()
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &got.body)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, response)
	}))
	t.Cleanup(srv.Close)

	return srv, got
}

func cfg(format, baseURL string) config.AIConfig {
	return config.AIConfig{Format: format, BaseURL: baseURL, APIKey: "sk-test", Model: "m1", MaxTokens: 64, Timeout: 5 * time.Second}
}

func TestCompleteOpenAIChat(t *testing.T) {
	srv, got := serve(t, http.StatusOK, `{"choices":[{"message":{"content":"{\"ok\":true}"}}]}`)
	text, err := New(cfg(config.AIFormatOpenAIChat, srv.URL+"/v1/")).Complete(context.Background(), "SYS", "USER")
	if err != nil || text != `{"ok":true}` {
		t.Fatalf("got %q, %v", text, err)
	}
	if got.path != "/v1/chat/completions" || got.header.Get("Authorization") != "Bearer sk-test" {
		t.Fatalf("request: path=%s auth=%q", got.path, got.header.Get("Authorization"))
	}
	if got.body["model"] != "m1" || got.body["max_tokens"] != float64(64) || got.body["temperature"] != float64(0) {
		t.Fatalf("body: %v", got.body)
	}
	if rf, _ := got.body["response_format"].(map[string]any); rf["type"] != "json_object" {
		t.Fatalf("response_format: %v", got.body["response_format"])
	}
	msgs, _ := got.body["messages"].([]any)
	if len(msgs) != 2 {
		t.Fatalf("messages: %v", msgs)
	}
	sys, _ := msgs[0].(map[string]any)
	usr, _ := msgs[1].(map[string]any)
	if sys["role"] != "system" || sys["content"] != "SYS" || usr["role"] != "user" || usr["content"] != "USER" {
		t.Fatalf("messages: %v", msgs)
	}
}

func TestCompleteAnthropic(t *testing.T) {
	srv, got := serve(t, http.StatusOK, `{"content":[{"type":"text","text":"{\"a\":"},{"type":"tool_use"},{"type":"text","text":"1}"}]}`)
	text, err := New(cfg(config.AIFormatAnthropic, srv.URL)).Complete(context.Background(), "SYS", "USER")
	if err != nil || text != `{"a":1}` {
		t.Fatalf("got %q, %v", text, err)
	}
	if got.path != "/messages" || got.header.Get("x-api-key") != "sk-test" || got.header.Get("anthropic-version") != anthropicVersion {
		t.Fatalf("request: path=%s headers=%v", got.path, got.header)
	}
	if got.header.Get("Authorization") != "" {
		t.Fatal("anthropic must not send Authorization")
	}
	if got.body["system"] != "SYS"+anthropicJSONHint || got.body["model"] != "m1" {
		t.Fatalf("body: %v", got.body)
	}
	msgs, _ := got.body["messages"].([]any)
	if len(msgs) != 1 {
		t.Fatalf("messages: %v", msgs)
	}
}

func TestCompleteUpstreamError(t *testing.T) {
	srv, _ := serve(t, http.StatusUnauthorized, `{"error":{"message":"bad key"}}`)
	_, err := New(cfg(config.AIFormatOpenAIChat, srv.URL)).Complete(context.Background(), "s", "u")
	var ae *Error
	if !errors.As(err, &ae) || ae.Status != http.StatusUnauthorized || ae.Message != "bad key" {
		t.Fatalf("got %v", err)
	}
}

func TestCompleteNotConfigured(t *testing.T) {
	c := cfg(config.AIFormatOpenAIChat, "http://127.0.0.1:1")
	c.APIKey = ""
	if _, err := New(c).Complete(context.Background(), "s", "u"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("got %v", err)
	}
}
