package model

import (
	"strings"
	"time"
)

// 交易种类。
const (
	TxKindAnalysis = "analysis"
	TxKindRedeem   = "redeem"
	TxKindAdjust   = "adjust"
	TxKindPayment  = "payment"
)

// BalanceTransaction is one ledger entry against a user's wallet. AmountCents
// is positive for credits (redeem / adjust / payment) and negative for debits
// (analysis); BalanceAfter is the wallet balance right after the entry.
// RefID points at the report (analysis), redeem code (redeem) or payment
// order (payment); OperatorID is the admin who made an adjustment.
type BalanceTransaction struct {
	ID           uint64 `gorm:"primaryKey"`
	UserID       uint64 `gorm:"index;not null"`
	AmountCents  int64  `gorm:"not null"`
	BalanceAfter int64  `gorm:"not null"`
	Kind         string `gorm:"index;not null"`
	RefID        uint64
	Note         string
	OperatorID   uint64
	CreatedAt    time.Time `gorm:"index"`
}

// RedeemCode is a single-use top-up voucher. RedeemedBy / RedeemedAt are nil
// until used; ExpiresAt nil means it never expires.
type RedeemCode struct {
	ID          uint64  `gorm:"primaryKey"`
	Code        string  `gorm:"uniqueIndex;not null"`
	AmountCents int64   `gorm:"not null"`
	Batch       string  `gorm:"index"`
	RedeemedBy  *uint64 `gorm:"index"`
	RedeemedAt  *time.Time
	ExpiresAt   *time.Time
	CreatedBy   uint64
	CreatedAt   time.Time
}

// redeemCodeEntropyBytes: 10 bytes is a multiple of 5 bits, so base32 encodes
// it into exactly 16 characters with no padding.
const redeemCodeEntropyBytes = 10

// NewRedeemCode generates a random 16-character uppercase base32 voucher code.
func NewRedeemCode() (string, error) {
	return randomBase32(redeemCodeEntropyBytes)
}

// NormalizeRedeemCode strips whitespace and '-' (users may type the code with
// separators) and upper-cases it so it matches the stored form.
func NormalizeRedeemCode(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch r {
		case '-', ' ', '\t', '\n', '\r':
			continue
		default:
			b.WriteRune(r)
		}
	}

	return strings.ToUpper(b.String())
}
