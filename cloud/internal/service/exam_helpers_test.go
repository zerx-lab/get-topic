package service

import (
	"context"
	"testing"
	"time"

	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/storage"
)

// fakeAI is an ai.Client returning canned text (or an error) and counting
// calls so tests can assert the model was / wasn't consulted.
type fakeAI struct {
	text  string
	err   error
	calls int
}

func (f *fakeAI) Complete(context.Context, string, string) (string, error) {
	f.calls++
	if f.err != nil {
		return "", f.err
	}

	return f.text, nil
}

// oneQuestionJSON is the canned model output used by most tests: a quiz page
// with a single choice question.
const oneQuestionJSON = `{"isQuizPage":true,"reason":"looks like a quiz","questions":[{"type":"single","stem":"What is 2+2?","options":[{"label":"A","text":"3"},{"label":"B","text":"4"}]}]}`

// testStartingBalance funds every userCtx user generously so billing only
// matters in the tests that call setBalance.
const testStartingBalance = 100_000

// examTestEnv wires the exam / question / live / billing handlers against a
// fresh in-memory DB, a local-disk storage backend under a temp dir, and a
// fakeAI.
type examTestEnv struct {
	db        *gorm.DB
	store     storage.Storage
	ai        *fakeAI
	rooms     *ExamRoomService
	question  *QuestionService
	live      *LiveService
	billing   *BillingService
	templates *PageTemplateService
}

func newExamTestEnv(t *testing.T) *examTestEnv {
	t.Helper()
	db := newTestDB(t)

	storageCfg := config.StorageConfig{
		Driver:       "local",
		LocalDir:     t.TempDir(),
		LocalBaseURL: "/uploads",
		SignedURLTTL: time.Hour,
	}
	store, err := storage.New(storageCfg)
	if err != nil {
		t.Fatalf("storage.New: %v", err)
	}
	m := media.New(store, storageCfg, []byte("test-sign-key"))
	cache := param.New(db)
	if err := cache.Load(context.Background()); err != nil {
		t.Fatalf("param.Load: %v", err)
	}
	fake := &fakeAI{text: oneQuestionJSON}

	return &examTestEnv{
		db:        db,
		store:     store,
		ai:        fake,
		rooms:     NewExamRoomService(db, store),
		question:  NewQuestionService(db, store, m, fake, cache),
		live:      NewLiveService(db, m),
		billing:   NewBillingService(db, cache),
		templates: NewPageTemplateService(db),
	}
}

// userCtx seeds a user with the given role and a generous balance and returns
// a context carrying its claims plus the user id.
func userCtx(t *testing.T, db *gorm.DB, email, role string) (context.Context, uint64) {
	t.Helper()
	seedUser(t, db, email, "password1", role)
	u, err := gorm.G[model.User](db).Where("email = ?", email).First(context.Background())
	if err != nil {
		t.Fatalf("load user %s: %v", email, err)
	}
	setBalance(t, db, u.ID, testStartingBalance)

	return auth.WithClaims(context.Background(), &auth.Claims{UserID: u.ID, Roles: []string{role}}), u.ID
}

func setBalance(t *testing.T, db *gorm.DB, userID uint64, cents int64) {
	t.Helper()
	if err := db.Model(&model.User{}).Where("id = ?", userID).Update("balance_cents", cents).Error; err != nil {
		t.Fatalf("set balance: %v", err)
	}
}

func balance(t *testing.T, db *gorm.DB, userID uint64) int64 {
	t.Helper()
	b, err := balanceOf(db, userID)
	if err != nil {
		t.Fatalf("read balance: %v", err)
	}

	return b
}

// analyzeReq builds a minimal AnalyzePageRequest for roomID, optionally
// carrying a live session token.
func analyzeReq(roomID uint64, sessionToken string) *zerxv1.AnalyzePageRequest {
	return &zerxv1.AnalyzePageRequest{
		ExamRoomId:   roomID,
		SessionToken: sessionToken,
		Url:          "https://example.com/quiz",
		Title:        "Quiz Page",
		Html:         "<html><body>quiz</body></html>",
	}
}
