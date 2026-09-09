package service

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	zerxv1 "github.com/zerx-lab/get-topic/gen/go/zerx/v1"
	"github.com/zerx-lab/get-topic/internal/config"
	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/model"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/storage"
)

func newSiteService(t *testing.T) *SiteSettingsService {
	t.Helper()
	db := newTestDB(t)
	cache := param.New(db)
	if err := cache.Load(context.Background()); err != nil {
		t.Fatalf("load params: %v", err)
	}
	cfg := config.StorageConfig{Driver: "local", LocalDir: t.TempDir(), LocalBaseURL: "/uploads", SignedURLTTL: time.Hour}
	store, err := storage.New(cfg)
	if err != nil {
		t.Fatalf("storage: %v", err)
	}
	return NewSiteSettingsService(db, cache, media.New(store, cfg, []byte("test-sign-key")))
}

func TestGetSiteSettingsRegisterDefaults(t *testing.T) {
	svc := newSiteService(t)
	res, err := svc.GetSiteSettings(context.Background(), connect.NewRequest(&zerxv1.GetSiteSettingsRequest{}))
	if err != nil {
		t.Fatalf("GetSiteSettings: %v", err)
	}
	if !res.Msg.GetRegisterEnabled() {
		t.Fatal("register_enabled default want true")
	}
	if !res.Msg.GetRegisterOpen() {
		t.Fatal("register_open want true by default")
	}
	if res.Msg.GetRegisterDefaultRole() != model.RoleUser {
		t.Fatalf("default role = %q, want user", res.Msg.GetRegisterDefaultRole())
	}
}

func TestUpdateSiteSettingsRejectsAdminDefaultRole(t *testing.T) {
	svc := newSiteService(t)
	_, err := svc.UpdateSiteSettings(context.Background(), connect.NewRequest(&zerxv1.UpdateSiteSettingsRequest{
		RegisterEnabled:     true,
		RegisterDefaultRole: model.RoleAdmin,
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("update admin default = %v, want InvalidArgument", connect.CodeOf(err))
	}
}

func TestUpdateSiteSettingsRejectsUnknownDefaultRole(t *testing.T) {
	svc := newSiteService(t)
	_, err := svc.UpdateSiteSettings(context.Background(), connect.NewRequest(&zerxv1.UpdateSiteSettingsRequest{
		RegisterDefaultRole: "missing",
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("update missing role = %v, want InvalidArgument", connect.CodeOf(err))
	}
}

func TestGetSiteSettingsRegisterClosedWhenDisabled(t *testing.T) {
	db := newTestDB(t)
	cache := param.New(db)
	_ = cache.Load(context.Background())
	cfg := config.StorageConfig{Driver: "local", LocalDir: t.TempDir(), LocalBaseURL: "/uploads", SignedURLTTL: time.Hour}
	store, _ := storage.New(cfg)
	svc := NewSiteSettingsService(db, cache, media.New(store, cfg, []byte("test-sign-key")))
	seedUser(t, db, "a@b.com", "password1", model.RoleAdmin)
	if err := cache.Set(context.Background(), siteRegisterEnabledKey, "false"); err != nil {
		t.Fatalf("disable register: %v", err)
	}

	res, err := svc.GetSiteSettings(context.Background(), connect.NewRequest(&zerxv1.GetSiteSettingsRequest{}))
	if err != nil {
		t.Fatalf("GetSiteSettings: %v", err)
	}
	if res.Msg.GetRegisterEnabled() || res.Msg.GetRegisterOpen() {
		t.Fatal("register want closed after explicit disable")
	}
}

func TestUpdateSiteSettingsPublishesPluginPackage(t *testing.T) {
	svc := newSiteService(t)
	ctx := context.Background()
	file := model.File{Name: "get-topic-1.2.0.zip", Key: "2026/09/abc.zip", Size: 1234, ContentType: "application/zip", Visibility: model.VisibilityPublic, UploadedBy: 1}
	if err := gorm.G[model.File](svc.db).Create(ctx, &file); err != nil {
		t.Fatalf("create file: %v", err)
	}

	res, err := svc.UpdateSiteSettings(ctx, connect.NewRequest(&zerxv1.UpdateSiteSettingsRequest{
		RegisterEnabled: true,
		PluginKey:       "/uploads/2026/09/abc.zip",
		PluginVersion:   " 1.2.0 ",
	}))
	if err != nil {
		t.Fatalf("UpdateSiteSettings: %v", err)
	}
	p := res.Msg.GetPlugin()
	if p == nil {
		t.Fatal("plugin want set")
	}
	if p.GetKey() != file.Key || p.GetVersion() != "1.2.0" || p.GetFileName() != file.Name || p.GetSize() != file.Size {
		t.Fatalf("plugin = %+v", p)
	}
	if p.GetDownloadUrl() != PluginDownloadPath {
		t.Fatalf("download_url = %q, want %q", p.GetDownloadUrl(), PluginDownloadPath)
	}

	// Clearing the key also drops the version.
	res, err = svc.UpdateSiteSettings(ctx, connect.NewRequest(&zerxv1.UpdateSiteSettingsRequest{
		RegisterEnabled: true,
		PluginVersion:   "1.2.0",
	}))
	if err != nil {
		t.Fatalf("clear plugin: %v", err)
	}
	if res.Msg.GetPlugin() != nil {
		t.Fatalf("plugin after clear = %+v, want nil", res.Msg.GetPlugin())
	}
	if v, _ := svc.cache.Get(sitePluginVersionKey); v != "" {
		t.Fatalf("plugin version after clear = %q, want empty", v)
	}
}

func TestUpdateSiteSettingsRejectsBadPluginPackage(t *testing.T) {
	svc := newSiteService(t)
	ctx := context.Background()
	png := model.File{Name: "a.png", Key: "2026/09/a.png", Visibility: model.VisibilityPublic, UploadedBy: 1}
	if err := gorm.G[model.File](svc.db).Create(ctx, &png); err != nil {
		t.Fatalf("create file: %v", err)
	}
	for _, key := range []string{"2026/09/missing.zip", png.Key} {
		_, err := svc.UpdateSiteSettings(ctx, connect.NewRequest(&zerxv1.UpdateSiteSettingsRequest{
			RegisterEnabled: true,
			PluginKey:       key,
		}))
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("plugin_key %q = %v, want InvalidArgument", key, connect.CodeOf(err))
		}
	}
}
