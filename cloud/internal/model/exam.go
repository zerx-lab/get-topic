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
// when the plugin captured no screenshot. SessionID links the report to the
// LiveSession that submitted it (nil when submitted without a session token).
// NavJumpIndexes is a JSON array of int32 question numbers reachable via an
// answer-sheet / index control (SubmitReport always writes "[]" when empty).
type Report struct {
	ID                   uint64  `gorm:"primaryKey"`
	ExamRoomID           uint64  `gorm:"index;not null"`
	SessionID            *uint64 `gorm:"index"`
	URL                  string  `gorm:"type:text"`
	Title                string
	IsQuizPage           bool
	Reason               string `gorm:"type:text"`
	AnalysisTitle        *string
	ScreenshotFileID     *uint64
	ScreenshotWidth      int
	ScreenshotHeight     int
	ScreenshotCapturedAt string
	NavHasNext           bool
	NavHasPrev           bool
	NavJumpIndexes       string `gorm:"type:text"`
	CreatedAt            time.Time
	UpdatedAt            time.Time
	DeletedAt            gorm.DeletedAt `gorm:"index"`
}

// Question is one question extracted from a Report. Options is a JSON array
// of {label,text} objects; Extra is a protojson-serialized google.protobuf.Struct
// (an unset extra is stored as the empty object "{}"). UserAnswer mirrors the
// plugin's live-observed selection on the page (see LiveService.SyncLiveSession);
// RemoteAnswer/RemoteNote/RemoteAnsweredAt are set by the operator via
// LiveService.SetLiveAnswer.
type Question struct {
	ID               uint64 `gorm:"primaryKey"`
	ExamRoomID       uint64 `gorm:"index;not null"`
	ReportID         uint64 `gorm:"index;not null"`
	Index            *int32
	Type             string `gorm:"index;not null"`
	Stem             string `gorm:"type:text"`
	Options          string `gorm:"type:text"`
	Score            *float64
	Answer           *string `gorm:"type:text"`
	Extra            string  `gorm:"type:text"`
	UserAnswer       *string `gorm:"type:text"`
	RemoteAnswer     *string `gorm:"type:text"`
	RemoteNote       string  `gorm:"type:text"`
	RemoteAnsweredAt *time.Time
	CreatedAt        time.Time
	UpdatedAt        time.Time
	DeletedAt        gorm.DeletedAt `gorm:"index"`
}

// LiveSession is one plugin tab connected to an exam room for real-time
// answering (see LiveService). Assisting marks the single session an operator
// is currently remote-controlling within its exam room (see
// LiveService.SetLiveAssisting: exclusive per room).
type LiveSession struct {
	ID              uint64 `gorm:"primaryKey"`
	ExamRoomID      uint64 `gorm:"index;not null"`
	Token           string `gorm:"uniqueIndex;not null"`
	ClientLabel     string
	PageURL         string `gorm:"type:text"`
	PageTitle       string
	CurrentReportID *uint64
	// No DB default: GORM's Create skips zero-valued columns that carry one,
	// which would silently turn Assisting=false into true.
	Assisting bool `gorm:"not null"`
	// NavSeq is the monotonic sequence of the last navigation command queued
	// for this session (0 = none ever queued); NavAckSeq is the highest seq
	// the plugin has acknowledged via SyncLiveSession.nav_ack_seq. A command
	// is pending while NavSeq > NavAckSeq. NavKind/NavIndex describe the
	// command at NavSeq (meaningless once acknowledged).
	// default:0 is required to ALTER TABLE ... ADD a NOT NULL column on
	// existing rows (SQLite refuses otherwise); the zero value is the intended
	// initial state, so GORM skipping it on Create is harmless here.
	NavSeq     uint64 `gorm:"not null;default:0"`
	NavAckSeq  uint64 `gorm:"not null;default:0"`
	NavKind    string
	NavIndex   int32
	LastSeenAt time.Time `gorm:"index"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// liveTokenEntropyBytes is the random entropy used by NewLiveToken: 32 bytes
// (256 bits) of session-credential strength.
const liveTokenEntropyBytes = 32

// NewLiveToken generates a random, plugin-facing live session token: 32
// random bytes, lowercase base32-encoded without padding.
func NewLiveToken() (string, error) {
	buf := make([]byte, liveTokenEntropyBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}

	return strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(buf)), nil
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
