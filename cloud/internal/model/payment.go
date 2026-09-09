package model

import (
	"crypto/rand"
	"encoding/hex"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Payment order lifecycle. An order starts pending, then transitions to paid
// exactly once (see service.MarkPaymentOrderPaid's conditional UPDATE); there
// is no failed/cancelled state — a pending order that is never paid simply
// expires and is swept by the payment_order_cleanup job.
const (
	PaymentStatusPending = "pending"
	PaymentStatusPaid    = "paid"
)

// Plan is an admin-defined top-up package: the buyer pays PriceCents and
// receives CreditCents, always strictly greater than PriceCents so a plan is
// never a worse deal than ad-hoc top-up (enforced by the handler, not GORM).
type Plan struct {
	ID          uint64 `gorm:"primaryKey"`
	Name        string `gorm:"not null"`
	Description string
	PriceCents  int64 `gorm:"not null"`
	CreditCents int64 `gorm:"not null"`
	Sort        int32 `gorm:"not null;default:0"`
	Enabled     bool  `gorm:"not null;default:true"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
	DeletedAt   gorm.DeletedAt `gorm:"index"`
}

// PaymentOrder is a single top-up / plan-purchase order against the ops
// payment gateway. PlanID 0 means ad-hoc top-up (any amount within the
// billing.topup_min/max_cents range, credited 1:1); a non-zero PlanID
// references the Plan bought at order time — PlanName/AmountCents/CreditCents
// are copied onto the order so later plan edits never change historical
// orders. OutTradeNo/CodeURL/ProviderTradeNo/PaidAt are filled once the
// gateway accepts the order / reports it paid.
type PaymentOrder struct {
	ID              uint64 `gorm:"primaryKey"`
	UserID          uint64 `gorm:"index;not null"`
	BizOrderNo      string `gorm:"uniqueIndex;not null"`
	OutTradeNo      string `gorm:"index"`
	PlanID          uint64 `gorm:"index"`
	PlanName        string
	Subject         string `gorm:"not null"`
	AmountCents     int64  `gorm:"not null"`
	CreditCents     int64  `gorm:"not null"`
	Status          string `gorm:"index;not null"`
	CodeURL         string
	ProviderTradeNo string
	PaidAt          *time.Time
	CreatedAt       time.Time `gorm:"index"`
	UpdatedAt       time.Time
}

// bizOrderNoEntropyBytes: 3 random bytes hex-encode to 6 uppercase characters.
const bizOrderNoEntropyBytes = 3

// NewBizOrderNo generates the gateway-facing order number: "GT" + the current
// unix-millis in uppercase base36 + 6 random uppercase hex characters. The
// whole string is restricted to [A-Z0-9] and stays well under 32 characters.
func NewBizOrderNo() (string, error) {
	b := make([]byte, bizOrderNoEntropyBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	ts := strings.ToUpper(strconv.FormatInt(time.Now().UnixMilli(), 36))

	return "GT" + ts + strings.ToUpper(hex.EncodeToString(b)), nil
}
