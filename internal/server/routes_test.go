package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jdbnet/ipam/internal/config"
)

func TestRoutesWithoutDatabase(t *testing.T) {
	cfg := &config.Config{SecretKey: "test-secret", Root: t.TempDir(), Port: "5000"}
	handler := New(cfg, nil, "IPAM", "", "").Handler()

	status, body := request(handler, http.MethodGet, "/api/v3/auth/capabilities", "")
	if status != http.StatusOK || !strings.Contains(body, `"sso_enabled":false`) {
		t.Fatalf("capabilities: %d %s", status, body)
	}

	status, body = request(handler, http.MethodPost, "/api/v3/auth/login", "{}")
	if status != http.StatusBadRequest || !strings.Contains(body, "required") {
		t.Fatalf("login: %d %s", status, body)
	}

	status, body = request(handler, http.MethodGet, "/api/v3/devices", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("devices: %d %s", status, body)
	}

	status, body = request(handler, http.MethodGet, "/api/v3/missing", "")
	if status != http.StatusNotFound || !strings.Contains(body, "Not found") {
		t.Fatalf("unknown api: %d %s", status, body)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v2/auth/login?api_key=legacy", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "required") {
		t.Fatalf("v2 login alias: %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Deprecation") != "true" || !strings.Contains(rec.Header().Get("Link"), "/api/v3/auth/login") {
		t.Fatalf("v2 alias headers: %v", rec.Header())
	}

	status, body = request(handler, http.MethodGet, "/", "")
	if status != http.StatusServiceUnavailable || !strings.Contains(body, "Frontend not built") {
		t.Fatalf("spa: %d %s", status, body)
	}
}

func request(handler http.Handler, method, path, payload string) (int, string) {
	var reader io.Reader
	if payload != "" {
		reader = strings.NewReader(payload)
	}
	req := httptest.NewRequest(method, path, reader)
	if payload != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec.Code, rec.Body.String()
}
