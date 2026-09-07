package model

import (
	"crypto/rand"
	"encoding/base32"
	"strings"
	"time"

	"gorm.io/gorm"
)

// ExamRoom is a named exam room the plugin submits questions into. The plugin
// identifies a room by its opaque Code (never the numeric ID); disabled rooms
// reject submissions (see CheckExamRoom / SubmitReport).
type ExamRoom struct {
	ID          uint64 `gorm:"primaryKey"`
	Name        string
	Code        string `gorm:"uniqueIndex;not null"`
	Description string
	// No DB default: GORM's Create skips zero-valued columns that carry one,
	// which would silently turn Status=false into true.
	Status    bool `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
	DeletedAt gorm.DeletedAt `gorm:"index"`
}

// Report is one submitted page (a PageReport minus its questions). The
// screenshot, when present, is stored as a model.File; ScreenshotFileID is nil
// when the plugin captured no screenshot.
type Report struct {
	ID                   uint64 `gorm:"primaryKey"`
	ExamRoomID           uint64 `gorm:"index;not null"`
	URL                  string `gorm:"type:text"`
	Title                string
	IsQuizPage           bool
	Reason               string `gorm:"type:text"`
	AnalysisTitle        *string
	ScreenshotFileID     *uint64
	ScreenshotWidth      int
	ScreenshotHeight     int
	ScreenshotCapturedAt string
	CreatedAt            time.Time
	UpdatedAt            time.Time
	DeletedAt            gorm.DeletedAt `gorm:"index"`
}

// Question is one question extracted from a Report. Options is a JSON array
// of {label,text} objects; Extra is a protojson-serialized google.protobuf.Struct
// (an unset extra is stored as the empty object "{}").
type Question struct {
	ID         uint64 `gorm:"primaryKey"`
	ExamRoomID uint64 `gorm:"index;not null"`
	ReportID   uint64 `gorm:"index;not null"`
	Index      *int32
	Type       string `gorm:"index;not null"`
	Stem       string `gorm:"type:text"`
	Options    string `gorm:"type:text"`
	Score      *float64
	Answer     *string `gorm:"type:text"`
	Extra      string  `gorm:"type:text"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
	DeletedAt  gorm.DeletedAt `gorm:"index"`
}

// examCodeEntropyBytes is the random entropy used by NewExamCode: 15 bytes is
// a multiple of 5 bits, so base32 encodes it into exactly 24 characters with
// no padding.
const examCodeEntropyBytes = 15

// NewExamCode generates a random, plugin-facing exam room code: 15 random
// bytes, lowercase base32-encoded without padding (24 characters).
func NewExamCode() (string, error) {
	buf := make([]byte, examCodeEntropyBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}

	return strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(buf)), nil
}
