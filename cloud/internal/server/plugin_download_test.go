package server

import (
	"context"
	"mime"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/database"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/storage"
)

func TestPluginDownloadHandler(t *testing.T) {
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := database.Migrate(db, nil); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	scfg := config.StorageConfig{Driver: "local", LocalDir: t.TempDir(), LocalBaseURL: "/uploads", SignedURLTTL: time.Hour}
	store, err := storage.New(scfg)
	if err != nil {
		t.Fatalf("storage.New: %v", err)
	}
	m := media.New(store, scfg, []byte("test-sign-key"))
	cache := param.New(db)
	if err := cache.Load(context.Background()); err != nil {
		t.Fatalf("load params: %v", err)
	}
	h := pluginDownloadHandler(m, db, cache)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/plugin/download", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unset status = %d, want 404", rec.Code)
	}

	ctx := context.Background()
	body := "PK\x03\x04zip-bytes"
	key := "2026/09/pkg.zip"
	if err := store.Save(ctx, key, strings.NewReader(body), int64(len(body)), "application/zip"); err != nil {
		t.Fatalf("save: %v", err)
	}
	f := model.File{Name: "get-topic-1.0.0.zip", Key: key, Size: int64(len(body)), ContentType: "application/zip", Visibility: model.VisibilityPrivate, UploadedBy: 1}
	if err := gorm.G[model.File](db).Create(ctx, &f); err != nil {
		t.Fatalf("create file: %v", err)
	}
	if err := cache.Set(ctx, "site.plugin_key", key); err != nil {
		t.Fatalf("set key: %v", err)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/plugin/download", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	disp, params, err := mime.ParseMediaType(rec.Header().Get("Content-Disposition"))
	if err != nil || disp != "attachment" || params["filename"] != "get-topic-1.0.0.zip" {
		t.Fatalf("Content-Disposition = %q (%v)", rec.Header().Get("Content-Disposition"), err)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/zip" {
		t.Fatalf("Content-Type = %q", got)
	}
	if rec.Body.String() != body {
		t.Fatalf("body = %q, want %q", rec.Body.String(), body)
	}
}
