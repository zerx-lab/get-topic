package server

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"strings"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/auth"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/database"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/storage"
)

func tinyJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 10))
	for y := range 10 {
		for x := range 16 {
			img.Set(x, y, color.RGBA{R: 200, G: 30, B: 30, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	return buf.Bytes()
}

// TestExamRoomWorkbook seeds one room with two pages (one with a stored
// screenshot, one whose File row points at a blob that no longer exists) and
// asserts the workbook links questions to their page row, embeds the
// available screenshot, and degrades the missing one to a cell note instead
// of failing the whole export.
func TestExamRoomWorkbook(t *testing.T) {
	ctx := context.Background()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := database.Migrate(db, nil); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	store, err := storage.New(config.StorageConfig{Driver: "local", LocalDir: t.TempDir(), LocalBaseURL: "/uploads"})
	if err != nil {
		t.Fatalf("storage: %v", err)
	}

	room := model.ExamRoom{Name: "Room", Status: true, OwnerID: 7}
	if err := gorm.G[model.ExamRoom](db).Create(ctx, &room); err != nil {
		t.Fatalf("create room: %v", err)
	}

	jpg := tinyJPEG(t)
	if err := store.Save(ctx, "exam/1/1.jpg", bytes.NewReader(jpg), int64(len(jpg)), "image/jpeg"); err != nil {
		t.Fatalf("save blob: %v", err)
	}
	okFile := model.File{Name: "1.jpg", Key: "exam/1/1.jpg", Size: int64(len(jpg)), ContentType: "image/jpeg", Visibility: model.VisibilityAuthenticated}
	goneFile := model.File{Name: "2.jpg", Key: "exam/1/2.jpg", Size: 1, ContentType: "image/jpeg", Visibility: model.VisibilityAuthenticated}
	for _, f := range []*model.File{&okFile, &goneFile} {
		if err := gorm.G[model.File](db).Create(ctx, f); err != nil {
			t.Fatalf("create file: %v", err)
		}
	}

	withShot := model.Report{ExamRoomID: room.ID, URL: "https://a.example/q1", Title: "Page 1", IsQuizPage: true, ScreenshotFileID: &okFile.ID, ScreenshotWidth: 16, ScreenshotHeight: 10}
	missingShot := model.Report{ExamRoomID: room.ID, URL: "https://a.example/q2", Title: "Page 2", IsQuizPage: true, ScreenshotFileID: &goneFile.ID}
	noShot := model.Report{ExamRoomID: room.ID, URL: "https://a.example/q3", Title: "Page 3"}
	for _, r := range []*model.Report{&withShot, &missingShot, &noShot} {
		if err := gorm.G[model.Report](db).Create(ctx, r); err != nil {
			t.Fatalf("create report: %v", err)
		}
	}

	answer := "B"
	questions := []model.Question{
		{ExamRoomID: room.ID, ReportID: withShot.ID, Type: "single", Stem: "2+2?", Options: `[{"label":"A","text":"3"},{"label":"B","text":"4"}]`, Answer: &answer, Extra: "{}"},
		{ExamRoomID: room.ID, ReportID: missingShot.ID, Type: "short", Stem: "Explain", Options: "[]", Extra: `{"k":1}`},
	}
	if err := gorm.G[model.Question](db).CreateInBatches(ctx, &questions, 10); err != nil {
		t.Fatalf("create questions: %v", err)
	}
	// A question in another room must not leak into this export.
	other := model.ExamRoom{Name: "Other", Status: true, OwnerID: 8}
	if err := gorm.G[model.ExamRoom](db).Create(ctx, &other); err != nil {
		t.Fatalf("create other room: %v", err)
	}
	otherRep := model.Report{ExamRoomID: other.ID, URL: "https://b.example"}
	if err := gorm.G[model.Report](db).Create(ctx, &otherRep); err != nil {
		t.Fatalf("create other report: %v", err)
	}
	if err := gorm.G[model.Question](db).Create(ctx, &model.Question{ExamRoomID: other.ID, ReportID: otherRep.ID, Type: "short", Stem: "LEAK", Extra: "{}"}); err != nil {
		t.Fatalf("create other question: %v", err)
	}

	owner := &auth.Claims{UserID: 7, Roles: []string{model.RoleUser}}
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	if err := writeExamRoomWorkbook(ctx, db, store, f, room.ID, owner); err != nil {
		t.Fatalf("writeExamRoomWorkbook: %v", err)
	}

	// Questions sheet: two rows, options rendered one per line, link to the page row.
	rows, err := f.GetRows(examSheetQuestions)
	if err != nil {
		t.Fatalf("GetRows(questions): %v", err)
	}
	if len(rows) != 3 {
		t.Fatalf("questions rows = %d, want header + 2", len(rows))
	}
	for _, row := range rows {
		if strings.Contains(strings.Join(row, "|"), "LEAK") {
			t.Fatalf("question from another room leaked: %v", row)
		}
	}
	if got := rows[1][3]; got != "单选题" {
		t.Fatalf("type label = %q, want 单选题", got)
	}
	if got := rows[1][5]; got != "A. 3\nB. 4" {
		t.Fatalf("options = %q", got)
	}
	if got := rows[1][12]; got != "" {
		t.Fatalf("empty extra should render blank, got %q", got)
	}
	if got := rows[2][12]; got != `{"k":1}` {
		t.Fatalf("extra = %q", got)
	}
	ok, link, err := f.GetCellHyperLink(examSheetQuestions, "P2")
	if err != nil || !ok {
		t.Fatalf("P2 hyperlink: ok=%v err=%v", ok, err)
	}
	if want := "'" + examSheetPages + "'!L2"; link != want {
		t.Fatalf("P2 link = %q, want %q", link, want)
	}
	if ok, _, _ := f.GetCellHyperLink(examSheetQuestions, "P3"); !ok {
		t.Fatalf("P3 should still link to its page row even though the blob is missing")
	}

	// Pages sheet: three rows; only the first has an embedded picture.
	pages, err := f.GetRows(examSheetPages)
	if err != nil {
		t.Fatalf("GetRows(pages): %v", err)
	}
	if len(pages) != 4 {
		t.Fatalf("pages rows = %d, want header + 3", len(pages))
	}
	pics, err := f.GetPictures(examSheetPages, "L2")
	if err != nil {
		t.Fatalf("GetPictures(L2): %v", err)
	}
	if len(pics) != 1 || !bytes.Equal(pics[0].File, jpg) {
		t.Fatalf("L2 should embed the stored screenshot bytes (got %d pictures)", len(pics))
	}
	if got, _ := f.GetCellValue(examSheetPages, "L3"); !strings.HasPrefix(got, "截图文件缺失") {
		t.Fatalf("L3 = %q, want missing-blob note", got)
	}
	if got, _ := f.GetCellValue(examSheetPages, "L4"); got != "无截图" {
		t.Fatalf("L4 = %q, want 无截图", got)
	}

	// Room sheet carries the counts.
	if got, _ := f.GetCellValue(examSheetRoom, "B7"); got != "2" {
		t.Fatalf("room question count = %q, want 2", got)
	}

	if err := writeExamRoomWorkbook(ctx, db, store, excelize.NewFile(), 424242, owner); !errors.Is(err, errExamRoomNotFound) {
		t.Fatalf("unknown room error = %v, want errExamRoomNotFound", err)
	}
	// Another user's room is invisible to a non-admin, visible to an admin.
	if err := writeExamRoomWorkbook(ctx, db, store, excelize.NewFile(), other.ID, owner); !errors.Is(err, errExamRoomNotFound) {
		t.Fatalf("foreign room error = %v, want errExamRoomNotFound", err)
	}
	admin := &auth.Claims{UserID: 1, Roles: []string{model.RoleAdmin}}
	if err := writeExamRoomWorkbook(ctx, db, store, excelize.NewFile(), other.ID, admin); err != nil {
		t.Fatalf("admin export of foreign room: %v", err)
	}
}
