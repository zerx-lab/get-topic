package config

import (
	"log/slog"
	"strings"
	"testing"
	"time"
)

func validProd() *Config {
	c := &Config{Env: "prod"}
	c.JWT.Secret = strings.Repeat("x", minJWTSecretBytes)
	c.Server.MaxRequestBytes = 1
	c.DB.MaxOpenConns = 10
	c.DB.MaxIdleConns = 2
	c.AI = AIConfig{Format: AIFormatOpenAIChat, BaseURL: "https://api.example.com/v1", APIKey: "k", Model: "m", MaxTokens: 1}
	c.Pay = PayConfig{GatewayURL: "https://ops.zerx.dev", Timeout: 15 * time.Second}
	return c
}

func TestValidateAI(t *testing.T) {
	c := validProd()
	c.AI.Format = "gemini"
	if err := c.Validate(); err == nil {
		t.Fatal("unknown AI_FORMAT accepted")
	}
	c = validProd()
	c.AI.APIKey = ""
	if err := c.Validate(); err == nil {
		t.Fatal("prod without AI_API_KEY accepted")
	}
	c.Env = "dev"
	if err := c.Validate(); err != nil {
		t.Fatalf("dev should accept unset AI credentials: %v", err)
	}
}

func TestValidateAIReasoning(t *testing.T) {
	c := validProd()
	c.AI.Reasoning = "off" // api.example.com is not in the dialect table
	if err := c.Validate(); err == nil || !strings.Contains(err.Error(), "AI_DIALECT=auto") {
		t.Fatalf("unidentifiable host with AI_REASONING must fail at boot, got %v", err)
	}
	c.AI.Dialect = AIDialectQwen
	if err := c.Validate(); err != nil {
		t.Fatalf("explicit dialect: %v", err)
	}
	c.AI.Dialect = "gemini"
	if err := c.Validate(); err == nil {
		t.Fatal("unknown AI_DIALECT accepted")
	}
	c = validProd()
	c.AI.Reasoning = "max"
	if err := c.Validate(); err == nil {
		t.Fatal("unknown AI_REASONING accepted")
	}
	c = validProd()
	c.AI.ExtraBody = `[1]`
	if err := c.Validate(); err == nil {
		t.Fatal("non-object AI_EXTRA_BODY accepted")
	}
	c = validProd()
	c.AI.Format = AIFormatAnthropic
	c.AI.Reasoning = "high"
	if err := c.Validate(); err != nil {
		t.Fatalf("anthropic ignores dialect: %v", err)
	}
}

func TestValidateProdRejectsWeakSecret(t *testing.T) {
	c := validProd()
	c.JWT.Secret = devJWTSecret
	if err := c.Validate(); err == nil {
		t.Fatal("placeholder secret must be rejected in prod")
	}
	c.JWT.Secret = strings.Repeat("x", minJWTSecretBytes-1)
	if err := c.Validate(); err == nil {
		t.Fatal("short secret must be rejected in prod")
	}
	c.JWT.Secret = strings.Repeat("x", minJWTSecretBytes)
	if err := c.Validate(); err != nil {
		t.Fatalf("valid prod config rejected: %v", err)
	}
}

func TestValidateDevAllowsPlaceholderSecret(t *testing.T) {
	c := validProd()
	c.Env = "dev"
	c.JWT.Secret = devJWTSecret
	if err := c.Validate(); err != nil {
		t.Fatalf("dev should accept placeholder: %v", err)
	}
}

func TestValidateRejectsBadLogSettings(t *testing.T) {
	c := validProd()
	c.Log.Level = "loud"
	if err := c.Validate(); err == nil {
		t.Fatal("bad LOG_LEVEL accepted")
	}
	c.Log.Level = ""
	c.Log.Format = "xml"
	if err := c.Validate(); err == nil {
		t.Fatal("bad LOG_FORMAT accepted")
	}
}

func TestValidateRejectsPoolAndBodyMisconfig(t *testing.T) {
	c := validProd()
	c.Server.MaxRequestBytes = 0
	if err := c.Validate(); err == nil {
		t.Fatal("zero max request bytes accepted")
	}
	c = validProd()
	c.DB.MaxIdleConns = c.DB.MaxOpenConns + 1
	if err := c.Validate(); err == nil {
		t.Fatal("idle > open accepted")
	}
}

func TestLogDefaultsFollowEnv(t *testing.T) {
	c := &Config{Env: "dev"}
	if lvl, _ := c.LogLevel(); lvl != slog.LevelDebug || c.LogJSON() {
		t.Fatalf("dev defaults: level=%v json=%v", lvl, c.LogJSON())
	}
	c.Env = "prod"
	if lvl, _ := c.LogLevel(); lvl != slog.LevelInfo || !c.LogJSON() {
		t.Fatalf("prod defaults: level=%v json=%v", lvl, c.LogJSON())
	}
	c.Log.Level, c.Log.Format = "warn", "text"
	if lvl, _ := c.LogLevel(); lvl != slog.LevelWarn || c.LogJSON() {
		t.Fatalf("explicit overrides ignored: level=%v json=%v", lvl, c.LogJSON())
	}
}
