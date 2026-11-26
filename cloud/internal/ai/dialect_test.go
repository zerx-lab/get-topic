package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/zerx-lab/get-topic/internal/config"
)

// TestReasoningFieldsPerDialect pins the wire spelling each vendor accepts and,
// just as important, the keys that must be absent (Kimi 400s on a foreign one).
func TestReasoningFieldsPerDialect(t *testing.T) {
	const ok = `{"choices":[{"message":{"content":"{}"}}]}`
	cases := []struct {
		dialect, reasoning, model string
		want                      string   // JSON fragment expected in the body
		absent                    []string // top-level keys that must not appear
	}{
		{config.AIDialectQwen, "off", "qwen3-flash", `"enable_thinking":false`, []string{"thinking", "reasoning_effort"}},
		{config.AIDialectQwen, "high", "qwen3-flash", `"enable_thinking":true`, nil},
		{config.AIDialectDeepSeek, "off", "deepseek-chat", `"thinking":{"type":"disabled"}`, []string{"reasoning_effort", "enable_thinking"}},
		{config.AIDialectDeepSeek, "low", "deepseek-chat", `"reasoning_effort":"low"`, nil},
		{config.AIDialectKimi, "off", "kimi-k2.5", `"thinking":{"type":"disabled"}`, []string{"reasoning_effort"}},
		{config.AIDialectKimi, "on", "kimi-k2.5", `"thinking":{"type":"enabled"}`, []string{"reasoning_effort"}},
		{config.AIDialectKimi, "off", "kimi-k2-thinking", ``, []string{"thinking", "reasoning_effort"}},
		{config.AIDialectZhipu, "off", "glm-4.5", `"thinking":{"type":"disabled"}`, nil},
		{config.AIDialectVolcengine, "off", "doubao-seed", `"thinking":{"type":"disabled"}`, nil},
		{config.AIDialectOpenAI, "off", "gpt-5.1", `"reasoning_effort":"none"`, []string{"thinking"}},
		{config.AIDialectOpenAI, "on", "gpt-5.1", `"reasoning_effort":"medium"`, nil},
		{config.AIDialectOpenRouter, "off", "x", `"reasoning":{"enabled":false}`, []string{"reasoning_effort"}},
		{config.AIDialectOpenRouter, "high", "x", `"reasoning":{"effort":"high"}`, nil},
		{config.AIDialectVLLM, "off", "x", `"chat_template_kwargs":{"enable_thinking":false}`, nil},
		{config.AIDialectOllama, "off", "x", `"think":false`, nil},
		{config.AIDialectQwen, "", "x", ``, []string{"enable_thinking", "thinking", "reasoning_effort"}},
		{config.AIDialectGeneric, "off", "x", ``, []string{"reasoning_effort", "thinking", "enable_thinking"}},
		{config.AIDialectGeneric, "high", "x", `"reasoning_effort":"high"`, []string{"thinking"}},
	}
	for _, tc := range cases {
		t.Run(tc.dialect+"/"+tc.reasoning+"/"+tc.model, func(t *testing.T) {
			srv, got := serve(t, http.StatusOK, ok)
			c := cfg(config.AIFormatOpenAIChat, srv.URL)
			c.Dialect, c.Reasoning, c.Model = tc.dialect, tc.reasoning, tc.model
			if _, err := New(c).Complete(context.Background(), "S", "U"); err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(got.body)
			if tc.want != "" && !strings.Contains(string(raw), tc.want) {
				t.Fatalf("body %s lacks %s", raw, tc.want)
			}
			for _, k := range tc.absent {
				if _, has := got.body[k]; has {
					t.Fatalf("body %s must not carry %q", raw, k)
				}
			}
		})
	}
}

// TestExtraBodyOverridesDialect: AI_EXTRA_BODY is the escape hatch and wins.
func TestExtraBodyOverridesDialect(t *testing.T) {
	srv, got := serve(t, http.StatusOK, `{"choices":[{"message":{"content":"{}"}}]}`)
	c := cfg(config.AIFormatOpenAIChat, srv.URL)
	c.Dialect, c.Reasoning = config.AIDialectKimi, "off"
	c.ExtraBody = `{"thinking":{"type":"enabled","keep":"all"},"top_p":0.9}`
	if _, err := New(c).Complete(context.Background(), "S", "U"); err != nil {
		t.Fatal(err)
	}
	th, _ := got.body["thinking"].(map[string]any)
	if th["type"] != "enabled" || th["keep"] != "all" || got.body["top_p"] != 0.9 {
		t.Fatalf("body: %v", got.body)
	}
}

func TestAutoDialectFromHost(t *testing.T) {
	cases := map[string]string{
		"https://ws-x.cn-beijing.maas.aliyuncs.com/compatible-mode/v1": config.AIDialectQwen,
		"https://dashscope.aliyuncs.com/compatible-mode/v1":            config.AIDialectQwen,
		"https://api.deepseek.com":                                     config.AIDialectDeepSeek,
		"https://api.moonshot.cn/v1":                                   config.AIDialectKimi,
		"https://openrouter.ai/api/v1":                                 config.AIDialectOpenRouter,
		"http://localhost:8000/v1":                                     config.AIDialectGeneric,
		"https://ai.zerx.dev/v1":                                       config.AIDialectGeneric,
	}
	for base, want := range cases {
		if got := (config.AIConfig{Dialect: config.AIDialectAuto, BaseURL: base}).ResolveDialect(); got != want {
			t.Errorf("%s: got %q want %q", base, got, want)
		}
	}
}

func TestAnthropicThinkingBudget(t *testing.T) {
	srv, got := serve(t, http.StatusOK, `{"content":[{"type":"text","text":"{}"}]}`)
	c := cfg(config.AIFormatAnthropic, srv.URL)
	c.MaxTokens, c.Reasoning = 8192, "high"
	if _, err := New(c).Complete(context.Background(), "S", "U"); err != nil {
		t.Fatal(err)
	}
	th, _ := got.body["thinking"].(map[string]any)
	if th["type"] != "enabled" || th["budget_tokens"] != float64(6144) || got.body["temperature"] != float64(1) {
		t.Fatalf("body: %v", got.body)
	}
	c.Reasoning = "off"
	srv2, got2 := serve(t, http.StatusOK, `{"content":[{"type":"text","text":"{}"}]}`)
	c.BaseURL = srv2.URL
	if _, err := New(c).Complete(context.Background(), "S", "U"); err != nil {
		t.Fatal(err)
	}
	if _, has := got2.body["thinking"]; has {
		t.Fatalf("off must omit thinking: %v", got2.body)
	}
}

func TestEmptyContentReportsReasoningBudget(t *testing.T) {
	srv, _ := serve(t, http.StatusOK, `{"choices":[{"finish_reason":"length","message":{"content":""}}],"usage":{"completion_tokens":64,"completion_tokens_details":{"reasoning_tokens":64}}}`)
	_, err := New(cfg(config.AIFormatOpenAIChat, srv.URL)).Complete(context.Background(), "S", "U")
	if err == nil || !strings.Contains(err.Error(), "finish_reason=length") || !strings.Contains(err.Error(), "reasoning_tokens=64") {
		t.Fatalf("err: %v", err)
	}
}

func TestExtractJSONObjectStripsThink(t *testing.T) {
	got, err := ExtractJSONObject("<think>plan: {a} then {b}\n</think>\n```json\n{\"ok\":true}\n```")
	if err != nil || got != `{"ok":true}` {
		t.Fatalf("got %q, %v", got, err)
	}
}
