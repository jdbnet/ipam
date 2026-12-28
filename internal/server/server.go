package server

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/config"
	"github.com/jdbnet/ipam/internal/ipam"
)

type contextKey int

const (
	sessionKey contextKey = iota
	userKey
)

type currentUser struct {
	ID       int64
	Name     string
	Email    string
	Perms    map[string]struct{}
	AuthType string
}

func (u *currentUser) Allows(permission string) bool {
	if u == nil {
		return false
	}
	_, ok := u.Perms[permission]
	return ok
}

func (u *currentUser) PermissionList() []string {
	if u == nil || len(u.Perms) == 0 {
		return []string{}
	}
	out := make([]string, 0, len(u.Perms))
	for name := range u.Perms {
		out = append(out, name)
	}
	slices.Sort(out)
	return out
}

type Server struct {
	cfg        *config.Config
	db         *sql.DB
	httpClient *http.Client
	orgMu      sync.RWMutex
	orgName    string
	orgLogo    string
	accent     string
	once       sync.Once
	handler    http.Handler
}

func New(cfg *config.Config, database *sql.DB, orgName, orgLogo, accent string) *Server {
	return &Server{
		cfg:        cfg,
		db:         database,
		httpClient: &http.Client{Timeout: 10 * time.Second},
		orgName:    orgName,
		orgLogo:    orgLogo,
		accent:     accent,
	}
}

func (s *Server) Handler() http.Handler {
	s.once.Do(func() { s.handler = s.routes() })
	return s.handler
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	handle := func(pattern string, h http.HandlerFunc) {
		mux.HandleFunc(pattern, s.wrap(h))
	}
	authn := func(pattern, perm string, h http.HandlerFunc) {
		handle(pattern, s.protect(perm, h))
	}
	anyPerm := func(pattern string, perms []string, h http.HandlerFunc) {
		handle(pattern, s.protectAny(perms, h))
	}

	handle("GET /api/v3/auth/capabilities", s.capabilities)
	handle("GET /api/v3/auth/sso/login", s.ssoLogin)
	handle("POST /api/v3/auth/sso/callback", s.ssoCallback)
	handle("POST /api/v3/auth/login", s.login)
	handle("POST /api/v3/auth/logout", s.logout)
	handle("GET /api/v3/auth/me", s.me)
	handle("POST /api/v3/auth/verify-2fa", s.verify2FA)
	handle("POST /api/v3/auth/setup-2fa", s.setup2FA)

	authn("GET /api/v3/account", "", s.account)
	authn("POST /api/v3/account/change-password", "", s.changePassword)
	authn("POST /api/v3/account/disable-2fa", "", s.disable2FA)
	authn("POST /api/v3/account/regenerate-backup-codes", "", s.regenerateBackupCodes)
	authn("GET /api/v3/info", "", s.info)

	authn("GET /api/v3/devices", "view_devices", s.listDevices)
	authn("POST /api/v3/devices", "add_device", s.createDevice)
	handle("/api/v3/devices/{path...}", s.deviceRoutes)

	authn("GET /api/v3/subnets", "view_subnet", s.listSubnets)
	authn("POST /api/v3/subnets", "add_subnet", s.createSubnet)
	authn("POST /api/v3/subnets/layout", "edit_subnet", s.subnetLayout)
	authn("GET /api/v3/subnets/{id}", "view_subnet", s.getSubnet)
	authn("PUT /api/v3/subnets/{id}", "edit_subnet", s.updateSubnet)
	authn("DELETE /api/v3/subnets/{id}", "delete_subnet", s.deleteSubnet)
	authn("GET /api/v3/subnets/{id}/next_free_ip", "view_subnet", s.nextFreeIP)
	authn("GET /api/v3/subnets/{id}/available-ips", "view_subnet", s.availableIPs)
	authn("GET /api/v3/subnets/{id}/export", "export_subnet_csv", s.exportSubnet)
	anyPerm("GET /api/v3/subnets/{id}/dhcp", []string{"view_dhcp", "configure_dhcp"}, s.getDHCP)
	authn("POST /api/v3/subnets/{id}/dhcp", "configure_dhcp", s.setDHCP)
	authn("PATCH /api/v3/subnets/{id}/custom-fields", "edit_subnet", s.patchSubnetFields)

	authn("GET /api/v3/racks", "view_racks", s.listRacks)
	authn("POST /api/v3/racks", "add_rack", s.createRack)
	authn("GET /api/v3/racks/{id}", "view_rack", s.getRack)
	authn("PUT /api/v3/racks/{id}", "add_rack", s.updateRack)
	authn("DELETE /api/v3/racks/{id}", "delete_rack", s.deleteRack)
	authn("POST /api/v3/racks/{id}/devices", "add_device_to_rack", s.addRackDevice)
	authn("DELETE /api/v3/racks/{id}/devices/{rackDeviceId}", "remove_device_from_rack", s.removeRackDevice)
	authn("GET /api/v3/racks/{id}/export", "export_rack_csv", s.exportRack)

	authn("GET /api/v3/tags", "view_tags", s.listTags)
	authn("POST /api/v3/tags", "add_tag", s.createTag)
	authn("GET /api/v3/tags/{id}", "view_tags", s.getTag)
	authn("PUT /api/v3/tags/{id}", "edit_tag", s.updateTag)
	authn("DELETE /api/v3/tags/{id}", "delete_tag", s.deleteTag)

	authn("GET /api/v3/custom_fields/{entity}", "view_custom_fields", s.listCustomFields)
	authn("POST /api/v3/custom_fields", "manage_custom_fields", s.createCustomField)
	authn("PUT /api/v3/custom_fields/{id}", "manage_custom_fields", s.updateCustomField)
	authn("DELETE /api/v3/custom_fields/{id}", "manage_custom_fields", s.deleteCustomField)
	authn("POST /api/v3/custom-fields/reorder", "manage_custom_fields", s.reorderCustomFields)

	authn("GET /api/v3/audit/actions", "view_audit", s.auditActions)
	authn("GET /api/v3/audit/export", "view_audit", s.exportAudit)
	authn("GET /api/v3/audit", "view_audit", s.listAudit)
	authn("GET /api/v3/ips/{ip}/history", "view_subnet", s.ipHistory)
	authn("PATCH /api/v3/ip-addresses/{id}", "edit_subnet", s.patchIPNotes)

	authn("GET /api/v3/users", "view_users", s.listUsers)
	authn("POST /api/v3/users", "manage_users", s.createUser)
	authn("PUT /api/v3/users/{id}", "manage_users", s.updateUser)
	authn("DELETE /api/v3/users/{id}", "manage_users", s.deleteUser)
	authn("GET /api/v3/roles", "view_users", s.listRoles)
	authn("POST /api/v3/roles", "manage_roles", s.createRole)
	authn("PUT /api/v3/roles/{id}", "manage_roles", s.updateRole)
	authn("DELETE /api/v3/roles/{id}", "manage_roles", s.deleteRole)
	authn("GET /api/v3/permissions", "manage_roles", s.listPermissions)
	authn("GET /api/v3/settings", "view_settings", s.getSettings)
	authn("PUT /api/v3/settings", "manage_settings", s.updateSettings)
	authn("GET /api/v3/api-keys", "view_settings", s.listAPIKeys)
	authn("POST /api/v3/api-keys", "manage_settings", s.createAPIKey)
	authn("PUT /api/v3/api-keys/{id}", "manage_settings", s.updateAPIKey)
	authn("POST /api/v3/api-keys/{id}/regenerate", "manage_settings", s.regenerateAPIKey)
	authn("DELETE /api/v3/api-keys/{id}", "manage_settings", s.deleteAPIKey)

	handle("POST /mcp", s.mcp)

	authn("GET /api/v3/dashboard", "view_index", s.dashboard)
	authn("GET /api/v3/search", "", s.search)
	authn("POST /api/v3/bulk/assign-ips", "add_device_ip", s.bulkAssignIPs)
	authn("POST /api/v3/bulk/create-devices", "add_device", s.bulkCreateDevices)
	anyPerm("GET /api/v3/ips/availability", []string{"add_device", "view_subnet"}, s.ipAvailability)
	authn("POST /api/v3/bulk/assign-tags", "assign_device_tag", s.bulkAssignTags)
	authn("POST /api/v3/bulk/export-subnets", "export_subnet_csv", s.bulkExportSubnets)

	handle("GET /api/openapi.json", s.openAPI)
	handle("GET /api/docs", s.apiDocs)
	handle("GET /favicon.ico", s.favicon)
	handle("GET /assets/{path...}", s.assets)
	mux.HandleFunc("/", s.wrap(s.spa))
	return redirectV2(mux)
}

// redirectV2 serves /api/v2 on the v3 handlers. The client keeps the response
// it would have received from v3, including the method and body, so scripts
// that do not follow HTTP redirects keep working.
func redirectV2(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if path != "/api/v2" && !strings.HasPrefix(path, "/api/v2/") {
			next.ServeHTTP(w, r)
			return
		}
		cloned := r.Clone(r.Context())
		cloned.URL.Path = "/api/v3" + strings.TrimPrefix(path, "/api/v2")
		cloned.URL.RawPath = ""
		w.Header().Set("Deprecation", "true")
		w.Header().Set("Link", "<"+cloned.URL.Path+`>; rel="successor-version"`)
		next.ServeHTTP(w, cloned)
	})
}

func (s *Server) wrap(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := s.loadSession(r)
		r = r.WithContext(context.WithValue(r.Context(), sessionKey, sess))
		cw := &cookieWriter{ResponseWriter: w, ensure: func() { s.persistSession(w, sess) }}
		defer cw.flush()
		next(cw, r)
	}
}

func (s *Server) protect(permission string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.authenticate(r)
		if err != nil {
			s.internal(w, err)
			return
		}
		if user == nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
			return
		}
		if permission != "" && !user.Allows(permission) {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "Permission denied", "permission": permission})
			return
		}
		sw := &statusCapture{ResponseWriter: w, code: http.StatusOK}
		next(sw, r.WithContext(context.WithValue(r.Context(), userKey, user)))
		s.auditAPI(r, user, sw.code)
	}
}

func (s *Server) protectAny(permissions []string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.authenticate(r)
		if err != nil {
			s.internal(w, err)
			return
		}
		if user == nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
			return
		}
		allowed := false
		for _, permission := range permissions {
			if user.Allows(permission) {
				allowed = true
				break
			}
		}
		if len(permissions) > 0 && !allowed {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "Permission denied", "permission": permissions})
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), userKey, user)))
	}
}

func actorID(user *currentUser) *int64 {
	if user == nil || user.ID == 0 {
		return nil
	}
	id := user.ID
	return &id
}

func (s *Server) auditAPI(r *http.Request, user *currentUser, status int) {
	if user == nil || user.AuthType != "api_key" || !mutating(r.Method) || s.db == nil {
		return
	}
	details := "API key " + user.Name + ": " + r.Method + " " + r.URL.Path + " (Status: " + itoa(status) + ")"
	if err := ipam.AddAudit(r.Context(), s.db, nil, "api_usage", details, nil); err != nil {
		slog.Error("failed to log API usage", "err", err)
	}
}

func (s *Server) authenticate(r *http.Request) (*currentUser, error) {
	if sess := sessionFrom(r.Context()); sess != nil && sess.LoggedIn && sess.UserID != 0 {
		return &currentUser{
			ID: sess.UserID, Name: sess.UserName, Email: sess.UserEmail,
			Perms: permSet(sess.Permissions), AuthType: "session",
		}, nil
	}
	key := apiKey(r)
	if key == "" || s.db == nil {
		return nil, nil
	}
	return s.userFromAPIKey(r.Context(), key)
}

func (s *Server) userFromAPIKey(ctx context.Context, key string) (*currentUser, error) {
	var name string
	var roleID sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT name, role_id FROM ApiKey WHERE token = ?`, auth.HashAPIKey(key)).Scan(&name, &roleID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	perms, err := loadRolePermissions(ctx, s.db, roleID)
	if err != nil {
		return nil, err
	}
	return &currentUser{Name: name, Perms: permSet(perms), AuthType: "api_key"}, nil
}

func loadPermissions(ctx context.Context, q ipam.Querier, userID int64) ([]string, error) {
	var roleID sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT role_id FROM User WHERE id = ?`, userID).Scan(&roleID)
	if errors.Is(err, sql.ErrNoRows) || !roleID.Valid {
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	return loadRolePermissions(ctx, q, roleID)
}

func loadRolePermissions(ctx context.Context, q ipam.Querier, roleID sql.NullInt64) ([]string, error) {
	if !roleID.Valid {
		return []string{}, nil
	}
	rows, err := q.QueryContext(ctx, `
		SELECT p.name FROM RolePermission rp
		JOIN Permission p ON rp.permission_id = p.id
		WHERE rp.role_id = ?`, roleID.Int64)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	perms := []string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		perms = append(perms, name)
	}
	slices.Sort(perms)
	return perms, rows.Err()
}

func (s *Server) establish(ctx context.Context, q ipam.Querier, sess *auth.Session, userID int64) error {
	var name, email string
	err := q.QueryRowContext(ctx, `SELECT name, email FROM User WHERE id = ?`, userID).Scan(&name, &email)
	if errors.Is(err, sql.ErrNoRows) {
		name, email = "", ""
	} else if err != nil {
		return err
	}
	perms, err := loadPermissions(ctx, q, userID)
	if err != nil {
		return err
	}
	sess.LoggedIn = true
	sess.UserID = userID
	sess.UserName = name
	sess.UserEmail = email
	sess.Permissions = perms
	sess.PendingUserID = 0
	sess.PendingEmail = ""
	sess.TempTOTPSecret = ""
	sess.Mark()
	return nil
}

func (s *Server) withTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Server) loadSession(r *http.Request) *auth.Session {
	cookie, err := r.Cookie("session")
	if err != nil || cookie.Value == "" {
		return &auth.Session{}
	}
	sess, err := auth.DecodeSession(s.cfg.SecretKey, cookie.Value)
	if err != nil {
		return &auth.Session{}
	}
	return sess
}

func (s *Server) persistSession(w http.ResponseWriter, sess *auth.Session) {
	if sess == nil || !sess.Dirty() {
		return
	}
	if sess.Cleared() {
		http.SetCookie(w, &http.Cookie{Name: "session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
		return
	}
	raw, err := sess.Encode(s.cfg.SecretKey)
	if err != nil {
		slog.Error("encode session", "err", err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: "session", Value: raw, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode,
	})
}

func sessionFrom(ctx context.Context) *auth.Session {
	sess, _ := ctx.Value(sessionKey).(*auth.Session)
	return sess
}

func userFrom(ctx context.Context) *currentUser {
	user, _ := ctx.Value(userKey).(*currentUser)
	return user
}

func permSet(names []string) map[string]struct{} {
	out := make(map[string]struct{}, len(names))
	for _, name := range names {
		out[name] = struct{}{}
	}
	return out
}

func apiKey(r *http.Request) string {
	if key := r.Header.Get("X-API-Key"); key != "" {
		return key
	}
	if key := r.URL.Query().Get("api_key"); key != "" {
		return key
	}
	authz := r.Header.Get("Authorization")
	if len(authz) > 7 && authz[:7] == "Bearer " {
		return authz[7:]
	}
	return ""
}

func mutating(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

type cookieWriter struct {
	http.ResponseWriter
	ensure func()
	done   bool
}

func (c *cookieWriter) flush() {
	if c.done {
		return
	}
	c.done = true
	if c.ensure != nil {
		c.ensure()
	}
}

func (c *cookieWriter) WriteHeader(code int) {
	c.flush()
	c.ResponseWriter.WriteHeader(code)
}

func (c *cookieWriter) Write(b []byte) (int, error) {
	c.flush()
	return c.ResponseWriter.Write(b)
}

type statusCapture struct {
	http.ResponseWriter
	code  int
	wrote bool
}

func (s *statusCapture) WriteHeader(code int) {
	if s.wrote {
		return
	}
	s.code = code
	s.wrote = true
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusCapture) Write(b []byte) (int, error) {
	if !s.wrote {
		s.WriteHeader(http.StatusOK)
	}
	return s.ResponseWriter.Write(b)
}

func (s *Server) branding() branding {
	s.orgMu.RLock()
	defer s.orgMu.RUnlock()
	logo := s.orgLogo
	if logo == "" {
		logo = config.DefaultLogo
	}
	accent := s.accent
	if accent == "" {
		accent = config.DefaultAccent
	}
	return branding{Name: s.orgName, Logo: logo, Accent: accent}
}

func (s *Server) setOrg(name, logo, accent string) {
	s.orgMu.Lock()
	s.orgName = name
	s.orgLogo = logo
	s.accent = accent
	s.orgMu.Unlock()
}

type branding struct {
	Name   string `json:"name"`
	Logo   string `json:"logo"`
	Accent string `json:"accent_color"`
}
