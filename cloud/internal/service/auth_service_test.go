package service

import (
	"context"
	"regexp"
	"testing"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/captcha"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/jobs"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/ratelimit"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// captureMailer records the 6-digit code from each sent message per recipient.
type captureMailer struct {
	codes map[string]string
	sent  int
}

var codeRe = regexp.MustCompile(`\b[0-9]{6}\b`)

func (m *captureMailer) Send(_ context.Context, to, _ string, body string) error {
	m.sent++
	m.codes[to] = codeRe.FindString(body)
	return nil
}

func newAuthService(t *testing.T, db *gorm.DB, cfg config.AuthConfig) *AuthService {
	t.Helper()
	issuer := auth.NewIssuer(config.JWTConfig{Secret: "test-secret", AccessTTL: 15 * time.Minute, RefreshTTL: time.Hour})
	guard := ratelimit.New(cfg.CaptchaThreshold, cfg.LockThreshold, cfg.LockFor, db)
	policy := auth.NewPolicy(config.PasswordPolicyConfig{MinLength: 8, HistoryCount: 3})
	m := &captureMailer{codes: map[string]string{}}
	paramCache := param.New(db)
	_ = paramCache.Load(context.Background())
	store, _ := storage.New(config.StorageConfig{Driver: "local", LocalDir: t.TempDir(), LocalBaseURL: "/uploads"})
	mr := media.New(store, config.StorageConfig{LocalBaseURL: "/uploads", SignedURLTTL: time.Hour}, []byte("test-sign-key"))
	return NewAuthService(db, issuer, guard, captcha.New(db), cfg, m, policy, paramCache, mr)
}

func sentCode(t *testing.T, svc *AuthService, email string) string {
	t.Helper()
	code := svc.mailer.(*captureMailer).codes[email]
	if code == "" {
		t.Fatalf("no verification code mailed to %s", email)
	}
	return code
}

// signUp registers and verifies in one go, returning the sign-in response.
func signUp(t *testing.T, svc *AuthService, email, name, password string) *zerxv1.VerifyEmailResponse {
	t.Helper()
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: email, Name: name, Password: password})); err != nil {
		t.Fatalf("register %s: %v", email, err)
	}
	res, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: email, Code: sentCode(t, svc, email)}))
	if err != nil {
		t.Fatalf("verify %s: %v", email, err)
	}
	return res.Msg
}

func seedUser(t *testing.T, db *gorm.DB, email, password, role string) {
	t.Helper()
	hash, err := auth.Hash(password)
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	u := model.User{Email: email, Name: "U", PasswordHash: hash, Status: true}
	if err := db.Create(&u).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	if role != "" {
		if err := db.Create(&model.UserRole{UserID: u.ID, RoleCode: role}).Error; err != nil {
			t.Fatalf("create user_role: %v", err)
		}
	}
}

func TestLoginCaptchaThreshold(t *testing.T) {
	db := newTestDB(t)
	cfg := config.AuthConfig{CaptchaThreshold: 2, LockThreshold: 5, LockFor: time.Hour}
	svc := newAuthService(t, db, cfg)
	seedUser(t, db, "a@b.com", "password1", "user")
	ctx := context.Background()

	// Two bad attempts to cross the captcha threshold.
	for range 2 {
		_, _ = svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "wrongpass1"}))
	}

	// Now a correct password but missing captcha must be rejected with InvalidArgument.
	_, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("login without captcha after threshold = %v, want InvalidArgument", connect.CodeOf(err))
	}
}

func TestLoginSuccessCreatesSessionAndLog(t *testing.T) {
	db := newTestDB(t)
	cfg := config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour}
	svc := newAuthService(t, db, cfg)
	seedUser(t, db, "a@b.com", "password1", "user")
	ctx := context.Background()

	res, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"}))
	if err != nil {
		t.Fatalf("Login: %v", err)
	}
	if res.Msg.GetSessionId() == "" || res.Msg.GetAccessToken() == "" {
		t.Fatal("login response missing session id or token")
	}

	var sessions int64
	db.Model(&model.UserSession{}).Count(&sessions)
	if sessions != 1 {
		t.Errorf("sessions = %d, want 1", sessions)
	}
}

func TestLoginSingleSessionEvictsOthers(t *testing.T) {
	db := newTestDB(t)
	cfg := config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour, SingleSession: true}
	svc := newAuthService(t, db, cfg)
	seedUser(t, db, "a@b.com", "password1", "user")
	ctx := context.Background()

	first, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"}))
	if err != nil {
		t.Fatalf("first login: %v", err)
	}
	second, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"}))
	if err != nil {
		t.Fatalf("second login: %v", err)
	}

	var sessions int64
	db.Model(&model.UserSession{}).Count(&sessions)
	// Single session: exactly one survives, and it is the most recent one (never 0).
	if sessions != 1 {
		t.Fatalf("single-session sessions = %d, want 1", sessions)
	}
	if first.Msg.GetSessionId() == second.Msg.GetSessionId() {
		t.Fatal("second login should mint a new session id")
	}

	var remaining model.UserSession
	if err := db.First(&remaining).Error; err != nil {
		t.Fatalf("read remaining session: %v", err)
	}
	if remaining.ID != second.Msg.GetSessionId() {
		t.Errorf("surviving session = %q, want the newest %q", remaining.ID, second.Msg.GetSessionId())
	}
}

func TestRegisterFirstUserAllowedWhenClosed(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if err := svc.param.Set(ctx, siteRegisterEnabledKey, "false"); err != nil {
		t.Fatalf("disable register: %v", err)
	}

	first := signUp(t, svc, "first@b.com", "First", "password1")
	if got := first.GetUser().GetRoles(); len(got) != 1 || got[0] != model.RoleAdmin {
		t.Fatalf("first user roles = %v, want [admin]", got)
	}

	_, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{
		Email: "second@b.com", Name: "Second", Password: "password1",
	}))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second register = %v, want FailedPrecondition", connect.CodeOf(err))
	}
}

func TestRegisterUsesConfiguredDefaultRole(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if err := db.Create(&model.Role{Code: "staff", Name: "Staff"}).Error; err != nil {
		t.Fatalf("create role: %v", err)
	}
	if err := svc.param.Set(ctx, siteRegisterEnabledKey, "true"); err != nil {
		t.Fatalf("enable register: %v", err)
	}
	if err := svc.param.Set(ctx, siteRegisterDefaultRoleKey, "staff"); err != nil {
		t.Fatalf("set default role: %v", err)
	}

	signUp(t, svc, "first@b.com", "First", "password1")
	res := signUp(t, svc, "staff@b.com", "Staff", "password1")
	if got := res.GetUser().GetRoles(); len(got) != 1 || got[0] != "staff" {
		t.Fatalf("second user roles = %v, want [staff]", got)
	}
}

func TestRegisterFallsBackWhenDefaultRoleIsAdmin(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if err := svc.param.Set(ctx, siteRegisterEnabledKey, "true"); err != nil {
		t.Fatalf("enable register: %v", err)
	}
	if err := svc.param.Set(ctx, siteRegisterDefaultRoleKey, model.RoleAdmin); err != nil {
		t.Fatalf("set default role: %v", err)
	}
	signUp(t, svc, "first@b.com", "First", "password1")
	res := signUp(t, svc, "second@b.com", "Second", "password1")
	if got := res.GetUser().GetRoles(); len(got) != 1 || got[0] != model.RoleUser {
		t.Fatalf("second user roles = %v, want [user]", got)
	}
}

func TestRegisterNeedsEmailCodeBeforeAccountExists(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()

	res, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "A", Password: "password1"}))
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if res.Msg.GetExpiresIn() <= 0 || res.Msg.GetResendAfter() <= 0 {
		t.Fatalf("register response = %+v, want positive expires_in/resend_after", res.Msg)
	}
	if n := countWhere(t, db, &model.User{}, "email = ?", "a@b.com"); n != 0 {
		t.Fatalf("users before verify = %d, want 0", n)
	}
	if _, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"})); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("login before verify = %v, want Unauthenticated", connect.CodeOf(err))
	}

	// A different password while the sign-up is live must not hijack it.
	_, err = svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "Evil", Password: "password2"}))
	if connect.CodeOf(err) != connect.CodeAlreadyExists {
		t.Fatalf("re-register with other password = %v, want AlreadyExists", connect.CodeOf(err))
	}

	code := sentCode(t, svc, "a@b.com")
	wrong := "000000"
	if wrong == code {
		wrong = "000001"
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: wrong})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("wrong code = %v, want InvalidArgument", connect.CodeOf(err))
	}

	ok, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: code}))
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if ok.Msg.GetAccessToken() == "" || ok.Msg.GetSessionId() == "" || ok.Msg.GetUser().GetEmail() != "a@b.com" {
		t.Fatalf("verify response = %+v, want tokens + user", ok.Msg)
	}
	if n := countWhere(t, db, &model.PendingRegistration{}, "email = ?", "a@b.com"); n != 0 {
		t.Fatalf("pending rows after verify = %d, want 0", n)
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: code})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("code reuse = %v, want InvalidArgument", connect.CodeOf(err))
	}
	if _, err := svc.Login(ctx, connect.NewRequest(&zerxv1.LoginRequest{Email: "a@b.com", Password: "password1"})); err != nil {
		t.Fatalf("login after verify: %v", err)
	}
}

func TestRegisterTooManyWrongCodesDropsPending(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "A", Password: "password1"})); err != nil {
		t.Fatalf("register: %v", err)
	}
	code := sentCode(t, svc, "a@b.com")
	wrong := "000000"
	if wrong == code {
		wrong = "000001"
	}
	for range registrationMaxAttempts {
		_, _ = svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: wrong}))
	}
	if n := countWhere(t, db, &model.PendingRegistration{}, "email = ?", "a@b.com"); n != 0 {
		t.Fatalf("pending rows after %d failures = %d, want 0", registrationMaxAttempts, n)
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: code})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("correct code after lockout = %v, want InvalidArgument", connect.CodeOf(err))
	}
}

func TestResendVerificationHonoursCooldown(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "A", Password: "password1"})); err != nil {
		t.Fatalf("register: %v", err)
	}
	first := sentCode(t, svc, "a@b.com")

	if _, err := svc.ResendVerification(ctx, connect.NewRequest(&zerxv1.ResendVerificationRequest{Email: "a@b.com"})); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("resend inside cooldown = %v, want ResourceExhausted", connect.CodeOf(err))
	}
	// Same registrant retrying inside the cooldown is a no-op, not a new mail.
	m := svc.mailer.(*captureMailer)
	sentBefore := m.sent
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "A", Password: "password1"})); err != nil {
		t.Fatalf("retry register: %v", err)
	}
	if m.sent != sentBefore {
		t.Fatalf("retry inside cooldown sent mail (%d -> %d)", sentBefore, m.sent)
	}

	if err := db.Model(&model.PendingRegistration{}).Where("email = ?", "a@b.com").
		Update("sent_at", time.Now().Add(-registrationResendCooldown-time.Second)).Error; err != nil {
		t.Fatalf("age sent_at: %v", err)
	}
	if _, err := svc.ResendVerification(ctx, connect.NewRequest(&zerxv1.ResendVerificationRequest{Email: "a@b.com"})); err != nil {
		t.Fatalf("resend after cooldown: %v", err)
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: first})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("old code after resend = %v, want InvalidArgument", connect.CodeOf(err))
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: sentCode(t, svc, "a@b.com")})); err != nil {
		t.Fatalf("verify with resent code: %v", err)
	}
}

func TestExpiredRegistrationIsPurgedAndReplaceable(t *testing.T) {
	db := newTestDB(t)
	svc := newAuthService(t, db, config.AuthConfig{CaptchaThreshold: 99, LockThreshold: 99, LockFor: time.Hour})
	ctx := context.Background()
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "a@b.com", Name: "A", Password: "password1"})); err != nil {
		t.Fatalf("register: %v", err)
	}
	stale := sentCode(t, svc, "a@b.com")
	if err := db.Model(&model.PendingRegistration{}).Where("email = ?", "a@b.com").
		Update("expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatalf("expire: %v", err)
	}
	if _, err := svc.VerifyEmail(ctx, connect.NewRequest(&zerxv1.VerifyEmailRequest{Email: "a@b.com", Code: stale})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("expired code = %v, want InvalidArgument", connect.CodeOf(err))
	}
	if _, err := svc.ResendVerification(ctx, connect.NewRequest(&zerxv1.ResendVerificationRequest{Email: "a@b.com"})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("resend for expired = %v, want NotFound", connect.CodeOf(err))
	}

	// Re-registering (even with another password) replaces the dead sign-up.
	res := signUp(t, svc, "a@b.com", "B", "password2")
	if res.GetUser().GetName() != "B" {
		t.Fatalf("replaced registration name = %q, want B", res.GetUser().GetName())
	}

	// The cleanup job sweeps whatever expired without ever being replaced.
	if _, err := svc.Register(ctx, connect.NewRequest(&zerxv1.RegisterRequest{Email: "c@b.com", Name: "C", Password: "password1"})); err != nil {
		t.Fatalf("register c: %v", err)
	}
	if err := db.Model(&model.PendingRegistration{}).Where("email = ?", "c@b.com").
		Update("expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatalf("expire c: %v", err)
	}
	if err := jobs.NewRegistry(db)["registration_cleanup"].Handler(ctx); err != nil {
		t.Fatalf("registration_cleanup: %v", err)
	}
	if n := countWhere(t, db, &model.PendingRegistration{}, "1 = 1"); n != 0 {
		t.Fatalf("pending rows after cleanup = %d, want 0", n)
	}
	if n := countWhere(t, db, &model.User{}, "email = ?", "c@b.com"); n != 0 {
		t.Fatalf("users for never-verified email = %d, want 0", n)
	}
}
