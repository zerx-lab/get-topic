package server

import (
	"errors"
	"mime"
	"net/http"

	"gorm.io/gorm"

	"github.com/zerx-lab/get-topic/internal/media"
	"github.com/zerx-lab/get-topic/internal/param"
	"github.com/zerx-lab/get-topic/internal/service"
)

// pluginDownloadHandler streams the published browser plugin zip
// (GET /api/plugin/download). It is public by design — the landing page links
// to it for anonymous visitors — and lives on the bare root mux like
// uploadHandler because it is a blob, not an RPC. Unlike the media handler it
// resolves the blob through the site setting (stable URL across re-uploads and
// storage drivers) and names the download after the original upload.
func pluginDownloadHandler(m *media.Media, db *gorm.DB, cache *param.Cache) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		f, err := service.CurrentPluginPackage(r.Context(), db, cache)
		if err != nil {
			if errors.Is(err, service.ErrNoPluginPackage) {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		rc, modtime, err := m.Open(r.Context(), f.Key)
		if err != nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		defer func() { _ = rc.Close() }()

		name := f.Name
		if name == "" {
			name = "plugin.zip"
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, name, modtime, rc)
	}
}
