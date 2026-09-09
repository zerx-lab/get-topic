package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/clientip"
	"github.com/zerx-lab/get-topic/internal/model"
)

// Email verification for sign-up. Register stores a PendingRegistration and
// emails a 6-digit code; VerifyEmail turns it into a User (deciding the role at
// that moment, so the first *verified* user is admin even if earlier sign-ups
// never completed). Pending rows whose code expired are deleted by the
// registration_cleanup job and replaced on re-register.
const (
	registrationCodeTTL        = 15 * time.Minute
	registrationResendCooldown = 60 * time.Second
	registrationMaxAttempts    = 5
	registrationSubject        = "注册验证码"
)

var errRegistrationCode = errors.New("验证码无效或已过期")

// newRegistrationCode returns a random zero-padded 6-digit code.
func newRegistrationCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}

	return fmt.Sprintf("%06d", n.Int64()), nil
}

// hashRegistrationCode salts the code with the email so equal codes for
// different registrations never share a hash.
func hashRegistrationCode(email, code string) string {
	sum := sha256.Sum256([]byte(email + "\n" + code))

	return hex.EncodeToString(sum[:])
}

// stampCode rotates the pending row's code and resets its lifetime/attempts.
func stampCode(p *model.PendingRegistration, code string, now time.Time) {
	p.CodeHash = hashRegistrationCode(p.Email, code)
	p.Attempts = 0
	p.SentAt = now
	p.ExpiresAt = now.Add(registrationCodeTTL)
}

func (s *AuthService) mailRegistrationCode(ctx context.Context, email, code string) error {
	body := fmt.Sprintf(`<p>您的注册验证码为：<b style="font-size:20px;letter-spacing:2px">%s</b></p><p>验证码 %d 分钟内有效。如果这不是您本人的操作，请忽略此邮件。</p>`,
		code, int(registrationCodeTTL.Minutes()))
	if err := s.mailer.Send(ctx, email, registrationSubject, body); err != nil {
		return connect.NewError(connect.CodeUnavailable, fmt.Errorf("验证码邮件发送失败: %w", err))
	}

	return nil
}

func codeResponse(p model.PendingRegistration, now time.Time) (expiresIn, resendAfter int64) {
	expiresIn = int64(p.ExpiresAt.Sub(now).Seconds())
	resendAfter = int64(p.SentAt.Add(registrationResendCooldown).Sub(now).Seconds())
	if resendAfter < 0 {
		resendAfter = 0
	}

	return expiresIn, resendAfter
}

// registrationOpen reports whether a new sign-up may proceed; the first user
// is always allowed so a fresh deployment can bootstrap its admin.
func (s *AuthService) registrationOpen(ctx context.Context) (userCount int64, err error) {
	userCount, err = gorm.G[model.User](s.db).Count(ctx, "id")
	if err != nil {
		return 0, connect.NewError(connect.CodeInternal, err)
	}
	if userCount > 0 && !siteRegisterEnabled(s.param) {
		return 0, connect.NewError(connect.CodeFailedPrecondition, errors.New("registration is closed"))
	}

	return userCount, nil
}

// Register stores a pending registration and emails its verification code.
// Retrying with the same email + password re-sends the code (subject to the
// cooldown); a different password while a live pending row exists is refused so
// nobody can hijack someone else's in-flight sign-up.
func (s *AuthService) Register(ctx context.Context, req *connect.Request[zerxv1.RegisterRequest]) (*connect.Response[zerxv1.RegisterResponse], error) {
	if _, err := s.registrationOpen(ctx); err != nil {
		return nil, err
	}
	email := req.Msg.GetEmail()

	_, err := gorm.G[model.User](s.db).Where("email = ?", email).First(ctx)
	switch {
	case err == nil:
		return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("email already in use"))
	case !errors.Is(err, gorm.ErrRecordNotFound):
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	now := time.Now()
	pending, err := gorm.G[model.PendingRegistration](s.db).Where("email = ?", email).First(ctx)
	switch {
	case err == nil && pending.ExpiresAt.After(now):
		if auth.Verify(pending.PasswordHash, req.Msg.GetPassword()) != nil {
			return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("该邮箱已提交注册，请查收验证码完成激活"))
		}
		expiresIn, resendAfter := codeResponse(pending, now)
		if resendAfter > 0 {
			return connect.NewResponse(&zerxv1.RegisterResponse{ExpiresIn: expiresIn, ResendAfter: resendAfter}), nil
		}
		if err := s.rotateRegistrationCode(ctx, pending, now); err != nil {
			return nil, err
		}

		return connect.NewResponse(&zerxv1.RegisterResponse{
			ExpiresIn:   int64(registrationCodeTTL.Seconds()),
			ResendAfter: int64(registrationResendCooldown.Seconds()),
		}), nil
	case err == nil:
		if err := s.db.WithContext(ctx).Where("id = ?", pending.ID).Delete(&model.PendingRegistration{}).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
	case !errors.Is(err, gorm.ErrRecordNotFound):
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	if err := s.policy.Validate(req.Msg.GetPassword()); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	hash, err := auth.Hash(req.Msg.GetPassword())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	code, err := newRegistrationCode()
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	p := model.PendingRegistration{Email: email, Name: req.Msg.GetName(), PasswordHash: hash}
	stampCode(&p, code, now)
	if err := gorm.G[model.PendingRegistration](s.db).Create(ctx, &p); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := s.mailRegistrationCode(ctx, email, code); err != nil {
		_ = s.db.WithContext(ctx).Where("id = ?", p.ID).Delete(&model.PendingRegistration{}).Error
		return nil, err
	}

	return connect.NewResponse(&zerxv1.RegisterResponse{
		ExpiresIn:   int64(registrationCodeTTL.Seconds()),
		ResendAfter: int64(registrationResendCooldown.Seconds()),
	}), nil
}

// rotateRegistrationCode issues and emails a fresh code for an existing pending row.
func (s *AuthService) rotateRegistrationCode(ctx context.Context, p model.PendingRegistration, now time.Time) error {
	code, err := newRegistrationCode()
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	stampCode(&p, code, now)
	err = s.db.WithContext(ctx).Model(&model.PendingRegistration{}).Where("id = ?", p.ID).Updates(map[string]any{
		"code_hash":  p.CodeHash,
		"attempts":   0,
		"sent_at":    p.SentAt,
		"expires_at": p.ExpiresAt,
	}).Error
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}

	return s.mailRegistrationCode(ctx, p.Email, code)
}

// ResendVerification emails a fresh code for a live pending registration.
func (s *AuthService) ResendVerification(ctx context.Context, req *connect.Request[zerxv1.ResendVerificationRequest]) (*connect.Response[zerxv1.ResendVerificationResponse], error) {
	now := time.Now()
	pending, err := gorm.G[model.PendingRegistration](s.db).
		Where("email = ? AND expires_at > ?", req.Msg.GetEmail(), now).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("注册申请不存在或已过期，请重新注册"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if _, resendAfter := codeResponse(pending, now); resendAfter > 0 {
		return nil, connect.NewError(connect.CodeResourceExhausted, fmt.Errorf("请 %d 秒后再重新发送", resendAfter))
	}
	if err := s.rotateRegistrationCode(ctx, pending, now); err != nil {
		return nil, err
	}

	return connect.NewResponse(&zerxv1.ResendVerificationResponse{
		ExpiresIn:   int64(registrationCodeTTL.Seconds()),
		ResendAfter: int64(registrationResendCooldown.Seconds()),
	}), nil
}

// VerifyEmail checks the emailed code, creates the account and signs it in.
func (s *AuthService) VerifyEmail(ctx context.Context, req *connect.Request[zerxv1.VerifyEmailRequest]) (*connect.Response[zerxv1.VerifyEmailResponse], error) {
	email := req.Msg.GetEmail()
	now := time.Now()
	pending, err := gorm.G[model.PendingRegistration](s.db).
		Where("email = ? AND expires_at > ?", email, now).First(ctx)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeInvalidArgument, errRegistrationCode)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if pending.CodeHash != hashRegistrationCode(email, req.Msg.GetCode()) {
		if pending.Attempts+1 >= registrationMaxAttempts {
			if err := s.db.WithContext(ctx).Where("id = ?", pending.ID).Delete(&model.PendingRegistration{}).Error; err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("验证码错误次数过多，请重新注册"))
		}
		if err := s.db.WithContext(ctx).Model(&model.PendingRegistration{}).Where("id = ?", pending.ID).
			Update("attempts", gorm.Expr("attempts + 1")).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("验证码错误"))
	}

	// Registration may have been closed since Register; the first user still passes.
	count, err := s.registrationOpen(ctx)
	if err != nil {
		return nil, err
	}
	roleCode := model.RoleAdmin
	if count > 0 {
		roleCode = siteRegisterDefaultRole(s.param)
		if roleCode == model.RoleAdmin {
			roleCode = model.RoleUser
		} else if _, rerr := gorm.G[model.Role](s.db).Where("code = ?", roleCode).First(ctx); rerr != nil {
			if !errors.Is(rerr, gorm.ErrRecordNotFound) {
				return nil, connect.NewError(connect.CodeInternal, rerr)
			}
			roleCode = model.RoleUser
		}
	}

	u := model.User{
		Email:        email,
		Name:         pending.Name,
		PasswordHash: pending.PasswordHash,
		Status:       true,
	}
	txErr := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Guard against a concurrent verify or an admin-created user racing us.
		if _, err := gorm.G[model.User](tx).Where("email = ?", email).First(ctx); err == nil {
			return connect.NewError(connect.CodeAlreadyExists, errors.New("email already in use"))
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := tx.Create(&u).Error; err != nil {
			return err
		}
		if err := tx.Create(&model.UserRole{UserID: u.ID, RoleCode: roleCode}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", pending.ID).Delete(&model.PendingRegistration{}).Error
	})
	if txErr != nil {
		var cerr *connect.Error
		if errors.As(txErr, &cerr) {
			return nil, cerr
		}
		return nil, connect.NewError(connect.CodeInternal, txErr)
	}
	_ = s.policy.RecordHistory(ctx, s.db, u.ID, u.PasswordHash)

	roles := []string{roleCode}
	ip, ua := clientip.Of(ctx, req), userAgent(req)
	sid, access, refresh, err := s.startSessionTx(ctx, u, roles, ip, ua)
	if err != nil {
		return nil, err
	}
	s.writeLoginLog(model.LoginLog{UserID: u.ID, Email: u.Email, IP: ip, UserAgent: ua, Success: true})

	return connect.NewResponse(&zerxv1.VerifyEmailResponse{
		AccessToken:  access,
		RefreshToken: refresh,
		User:         toProtoUser(u, roles, false, s.media),
		SessionId:    sid,
	}), nil
}
