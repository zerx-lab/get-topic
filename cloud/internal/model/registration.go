package model

import "time"

// PendingRegistration is a sign-up awaiting email verification. No User row
// exists until VerifyEmail succeeds; rows whose code expired are swept by the
// registration_cleanup job (and replaced on re-register), so an unverified
// account leaves nothing behind. Only the SHA-256 hash of the code is stored.
type PendingRegistration struct {
	ID           uint64    `gorm:"primaryKey"`
	Email        string    `gorm:"uniqueIndex;not null"`
	Name         string    `gorm:"not null"`
	PasswordHash string    `gorm:"not null"`
	CodeHash     string    `gorm:"not null"`
	Attempts     int       `gorm:"not null;default:0"`
	SentAt       time.Time `gorm:"not null"`
	ExpiresAt    time.Time `gorm:"not null;index"`
	CreatedAt    time.Time
}
