package server

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func (s *Server) openAPI(w http.ResponseWriter, r *http.Request) {
	path := filepath.Join(s.cfg.Root, "openapi.json")
	if _, err := os.Stat(path); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "OpenAPI spec not found"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	http.ServeFile(w, r, path)
}

func (s *Server) apiDocs(w http.ResponseWriter, r *http.Request) {
	path := filepath.Join(s.cfg.Root, "static", "swagger.html")
	if _, err := os.Stat(path); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Swagger UI not found"})
		return
	}
	http.ServeFile(w, r, path)
}

func (s *Server) favicon(w http.ResponseWriter, r *http.Request) {
	logo := s.branding().Logo
	if strings.HasPrefix(logo, "http://") || strings.HasPrefix(logo, "https://") {
		http.Redirect(w, r, logo, http.StatusFound)
		return
	}
	path := logo
	if !filepath.IsAbs(path) {
		path = filepath.Join(s.cfg.Root, logo)
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, path)
}

func (s *Server) assets(w http.ResponseWriter, r *http.Request) {
	root := filepath.Join(s.cfg.Root, "static", "dist", "assets")
	full, ok := safeJoin(root, r.PathValue("path"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	info, err := os.Stat(full)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, full)
}

func (s *Server) spa(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "api" || strings.HasPrefix(path, "api/") {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
		return
	}
	dist := filepath.Join(s.cfg.Root, "static", "dist")
	index := filepath.Join(dist, "index.html")
	if _, err := os.Stat(index); err != nil {
		http.Error(w, "Frontend not built. Run: cd frontend && npm ci && npm run build", http.StatusServiceUnavailable)
		return
	}
	if path != "" {
		if full, ok := safeJoin(dist, path); ok {
			if info, err := os.Stat(full); err == nil && !info.IsDir() {
				http.ServeFile(w, r, full)
				return
			}
		}
	}
	http.ServeFile(w, r, index)
}

func safeJoin(root, name string) (string, bool) {
	clean := filepath.Clean("/" + name)
	full := filepath.Join(root, clean)
	rel, err := filepath.Rel(root, full)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	return full, true
}
