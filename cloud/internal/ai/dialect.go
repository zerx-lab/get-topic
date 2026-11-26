package ai

import (
	"regexp"

	"github.com/zerx-lab/get-topic/internal/config"
)

// thinkingOnlyModel matches models whose reasoning cannot be switched off;
// AI_REASONING=off is a no-op for them and only warned about at boot.
var thinkingOnlyModel = regexp.MustCompile(`(?i)reasoner|thinking|qwq|^o[1-9]`)

// effort maps the config level to the OpenAI-style reasoning_effort value.
func effort(reasoning string) string {
	switch reasoning {
	case config.AIReasoningLow, config.AIReasoningMedium, config.AIReasoningHigh:
		return reasoning
	default:
		return config.AIReasoningMedium
	}
}

// reasoningFields returns the vendor-specific body keys that express
// reasoning under dialect. Exactly one spelling is emitted: several vendors
// (Kimi) reject a request carrying a foreign vendor's key alongside their own.
// Empty reasoning emits nothing.
func reasoningFields(dialect, reasoning, model string) map[string]any {
	if reasoning == "" {
		return nil
	}
	off := reasoning == config.AIReasoningOff
	onOff := func(v bool) string {
		if v {
			return "enabled"
		}
		return "disabled"
	}
	switch dialect {
	case config.AIDialectQwen:
		return map[string]any{"enable_thinking": !off}
	case config.AIDialectDeepSeek:
		m := map[string]any{"thinking": map[string]string{"type": onOff(!off)}}
		if !off {
			m["reasoning_effort"] = effort(reasoning)
		}
		return m
	case config.AIDialectKimi:
		// Thinking-only Kimi models reject the switch outright.
		if thinkingOnlyModel.MatchString(model) {
			return nil
		}
		return map[string]any{"thinking": map[string]string{"type": onOff(!off)}}
	case config.AIDialectZhipu, config.AIDialectVolcengine:
		return map[string]any{"thinking": map[string]string{"type": onOff(!off)}}
	case config.AIDialectOpenAI:
		if off {
			return map[string]any{"reasoning_effort": "none"}
		}
		return map[string]any{"reasoning_effort": effort(reasoning)}
	case config.AIDialectOpenRouter:
		if off {
			return map[string]any{"reasoning": map[string]any{"enabled": false}}
		}
		return map[string]any{"reasoning": map[string]any{"effort": effort(reasoning)}}
	case config.AIDialectVLLM:
		return map[string]any{"chat_template_kwargs": map[string]bool{"enable_thinking": !off}}
	case config.AIDialectOllama:
		return map[string]any{"think": !off}
	case config.AIDialectGeneric:
		// Unknown gateway: never force a switch it may reject; only opt in.
		if off {
			return nil
		}
		return map[string]any{"reasoning_effort": effort(reasoning)}
	}

	return nil
}

// anthropicThinking returns the Messages API thinking block, or nil to omit
// it (Anthropic's default is no extended thinking).
func anthropicThinking(reasoning string, maxTokens int) map[string]any {
	switch reasoning {
	case "", config.AIReasoningOff:
		return nil
	}
	// budget_tokens must be < max_tokens and >= 1024.
	budget := maxTokens / 2
	switch reasoning {
	case config.AIReasoningLow:
		budget = maxTokens / 4
	case config.AIReasoningHigh:
		budget = maxTokens * 3 / 4
	}
	if budget < 1024 {
		budget = 1024
	}
	if budget >= maxTokens {
		return nil
	}

	return map[string]any{"type": "enabled", "budget_tokens": budget}
}
