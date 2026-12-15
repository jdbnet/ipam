package server

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"strings"

	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) capabilities(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"sso_enabled": s.cfg.SSO.Enabled})
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	email := strings.TrimSpace(strVal(body["email"]))
	password := strVal(body["password"])
	if email == "" || password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Email and password required"})
		return
	}
	var userID int64
	var hash string
	err := s.db.QueryRowContext(r.Context(), `SELECT id, password FROM User WHERE email = ?`, email).Scan(&userID, &hash)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !auth.VerifyPassword(password, hash)) {
		slog.Info("failed login attempt", "email", email)
		if auditErr := ipam.AddAudit(r.Context(), s.db, nil, "login_failed", "Failed sign-in for "+email, nil); auditErr != nil {
			slog.Error("failed to log sign-in", "err", auditErr)
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Invalid email or password"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	var totpEnabled, setupComplete, roleRequires sql.NullBool
	err = s.db.QueryRowContext(r.Context(), `
		SELECT u.totp_enabled, u.two_fa_setup_complete, r.require_2fa
		FROM User u LEFT JOIN Role r ON u.role_id = r.id WHERE u.id = ?`, userID).
		Scan(&totpEnabled, &setupComplete, &roleRequires)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		s.internal(w, err)
		return
	}
	sess := sessionFrom(r.Context())
	if roleRequires.Valid && roleRequires.Bool && !(setupComplete.Valid && setupComplete.Bool) {
		sess.PendingUserID = userID
		sess.PendingEmail = email
		sess.Mark()
		writeJSON(w, http.StatusOK, map[string]bool{"requires_setup": true})
		return
	}
	if totpEnabled.Valid && totpEnabled.Bool {
		sess.PendingUserID = userID
		sess.PendingEmail = email
		sess.Mark()
		writeJSON(w, http.StatusOK, map[string]bool{"requires_2fa": true})
		return
	}
	if err := s.establish(r.Context(), s.db, sess, userID); err != nil {
		s.internal(w, err)
		return
	}
	if auditErr := ipam.AddAudit(r.Context(), s.db, &userID, "login", "Signed in as "+email, nil); auditErr != nil {
		slog.Error("failed to log sign-in", "err", auditErr)
	}
	slog.Info("user logged in", "email", email)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if sess := sessionFrom(r.Context()); sess != nil {
		if sess.LoggedIn && sess.UserID != 0 {
			id := sess.UserID
			who := sess.UserEmail
			if who == "" {
				who = sess.UserName
			}
			if auditErr := ipam.AddAudit(r.Context(), s.db, &id, "logout", "Signed out "+who, nil); auditErr != nil {
				slog.Error("failed to log sign-out", "err", auditErr)
			}
		}
		sess.Clear()
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	brand := s.branding()
	resp := map[string]any{
		"logged_in":   false,
		"app_version": s.cfg.Version,
		"org":         brand,
	}
	user, err := s.authenticate(r)
	if err != nil {
		s.internal(w, err)
		return
	}
	if user != nil {
		resp["logged_in"] = true
		resp["user"] = map[string]any{"id": user.ID, "name": user.Name, "email": user.Email}
		resp["permissions"] = user.PermissionList()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) verify2FA(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	sess := sessionFrom(r.Context())
	if sess == nil || sess.PendingUserID == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No pending login"})
		return
	}
	code := strings.TrimSpace(strVal(body["code"]))
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Verification code required"})
		return
	}
	useBackup := boolVal(body["use_backup"])
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var secret sql.NullString
		var backups sql.NullString
		err := tx.QueryRowContext(r.Context(), `SELECT totp_secret, backup_codes FROM User WHERE id = ?`, sess.PendingUserID).Scan(&secret, &backups)
		if errors.Is(err, sql.ErrNoRows) {
			return ipam.E(http.StatusNotFound, "User not found")
		}
		if err != nil {
			return err
		}
		if !secret.Valid || secret.String == "" {
			return ipam.E(http.StatusBadRequest, "2FA is not configured for this account")
		}
		if useBackup {
			if !backups.Valid || backups.String == "" {
				return ipam.E(http.StatusBadRequest, "No backup codes available")
			}
			valid, updated := auth.ConsumeBackupCode(backups.String, code)
			if !valid {
				return ipam.E(http.StatusUnauthorized, "Invalid backup code")
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE User SET backup_codes = ? WHERE id = ?`, updated, sess.PendingUserID); err != nil {
				return err
			}
		} else {
			if len(code) != 6 || !digitsOnly(code) {
				return ipam.E(http.StatusBadRequest, "Invalid code format")
			}
			if !auth.VerifyTOTP(secret.String, code) {
				return ipam.E(http.StatusUnauthorized, "Invalid verification code")
			}
		}
		if err := s.establish(r.Context(), tx, sess, sess.PendingUserID); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &sess.UserID, "login", "Signed in with two-factor authentication", nil)
	})
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) setup2FA(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	action := strVal(body["action"])
	if action == "" {
		action = "generate"
	}
	sess := sessionFrom(r.Context())
	userID := int64(0)
	if sess != nil {
		if sess.PendingUserID != 0 {
			userID = sess.PendingUserID
		} else if sess.LoggedIn {
			userID = sess.UserID
		}
	}
	if userID == 0 {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Not authenticated"})
		return
	}
	switch action {
	case "generate":
		var email string
		err := s.db.QueryRowContext(r.Context(), `SELECT email FROM User WHERE id = ?`, userID).Scan(&email)
		if errors.Is(err, sql.ErrNoRows) {
			email = ""
		} else if err != nil {
			s.internal(w, err)
			return
		}
		secret, _, qr, err := auth.NewTOTP(email)
		if err != nil {
			s.internal(w, err)
			return
		}
		sess.TempTOTPSecret = secret
		sess.Mark()
		writeJSON(w, http.StatusOK, map[string]any{"secret": secret, "qr_code": qr, "email": email})
	case "verify":
		code := strings.TrimSpace(strVal(body["code"]))
		secret := ""
		if sess != nil {
			secret = sess.TempTOTPSecret
		}
		if secret == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Session expired. Generate a new secret."})
			return
		}
		if !auth.VerifyTOTP(secret, code) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Invalid code"})
			return
		}
		codes, err := auth.GenerateBackupCodes()
		if err != nil {
			s.internal(w, err)
			return
		}
		encoded, _ := json.Marshal(codes)
		err = s.withTx(r.Context(), func(tx *sql.Tx) error {
			_, err := tx.ExecContext(r.Context(), `
				UPDATE User SET totp_secret = ?, totp_enabled = TRUE, backup_codes = ?, two_fa_setup_complete = TRUE
				WHERE id = ?`, secret, string(encoded), userID)
			if err != nil {
				return err
			}
			if sess.PendingUserID == userID {
				if err := s.establish(r.Context(), tx, sess, userID); err != nil {
					return err
				}
			} else {
				sess.TempTOTPSecret = ""
				sess.Mark()
			}
			return ipam.AddAudit(r.Context(), tx, &userID, "enable_2fa", "Enabled two-factor authentication", nil)
		})
		if err != nil {
			s.writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "backup_codes": codes})
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid action"})
	}
}

func (s *Server) ssoLogin(w http.ResponseWriter, r *http.Request) {
	if !s.ssoReady() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SSO is not configured"})
		return
	}
	doc, err := s.oidc(r.Context())
	if err != nil {
		slog.Error("failed to fetch OIDC configuration", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to fetch OIDC configuration"})
		return
	}
	state, err := auth.TokenURLSafe(32)
	if err != nil {
		s.internal(w, err)
		return
	}
	verifier, err := auth.TokenURLSafe(64)
	if err != nil {
		s.internal(w, err)
		return
	}
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	sess := sessionFrom(r.Context())
	sess.SSOState = state
	sess.SSOCodeVerifier = verifier
	sess.Mark()
	redirectURI := publicBase(r) + "/sso/callback"
	query := url.Values{}
	query.Set("response_type", "code")
	query.Set("client_id", s.cfg.SSO.ClientID)
	query.Set("redirect_uri", redirectURI)
	query.Set("scope", "openid email profile")
	query.Set("state", state)
	query.Set("code_challenge", challenge)
	query.Set("code_challenge_method", "S256")
	sep := "?"
	if strings.Contains(doc.AuthorizationEndpoint, "?") {
		sep = "&"
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": doc.AuthorizationEndpoint + sep + query.Encode()})
}

func (s *Server) ssoCallback(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	code := strVal(body["code"])
	state := strVal(body["state"])
	if code == "" || state == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing code or state"})
		return
	}
	sess := sessionFrom(r.Context())
	if sess == nil || state != sess.SSOState {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid state"})
		return
	}
	verifier := sess.SSOCodeVerifier
	if verifier == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing code verifier in session"})
		return
	}
	if !s.cfg.SSO.Enabled {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "SSO is not enabled"})
		return
	}
	doc, err := s.oidc(r.Context())
	if err != nil {
		slog.Error("failed to fetch OIDC configuration", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to fetch OIDC configuration"})
		return
	}
	redirectURI := publicBase(r) + "/sso/callback"
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", s.cfg.SSO.ClientID)
	form.Set("client_secret", s.cfg.SSO.ClientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", redirectURI)
	form.Set("code_verifier", verifier)
	tokenBody, status, err := s.postForm(r.Context(), doc.TokenEndpoint, form)
	if err != nil || status >= 300 {
		slog.Error("SSO token exchange failed", "err", err, "status", status)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "SSO token exchange failed"})
		return
	}
	var tokenData struct {
		IDToken string `json:"id_token"`
	}
	if err := json.Unmarshal(tokenBody, &tokenData); err != nil || tokenData.IDToken == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No ID token returned"})
		return
	}
	if doc.JWKSURI == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid ID token"})
		return
	}
	keys, err := s.jwks(r.Context(), doc.JWKSURI)
	if err != nil {
		slog.Error("failed to decode or validate ID token", "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid ID token"})
		return
	}
	email, err := validateIDToken(tokenData.IDToken, s.cfg.SSO.Issuer, s.cfg.SSO.ClientID, keys)
	if err != nil || email == "" {
		if err != nil {
			slog.Error("failed to decode or validate ID token", "err", err)
		}
		if email == "" && err == nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No email provided in ID token"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid ID token"})
		return
	}
	var id int64
	err = s.db.QueryRowContext(r.Context(), `SELECT id FROM User WHERE email = ?`, email).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		if auditErr := ipam.AddAudit(r.Context(), s.db, nil, "sso_failed", "SSO login failed: User not found ("+email+")", nil); auditErr != nil {
			slog.Error("sso audit", "err", auditErr)
		}
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Account not found."})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	err = s.withTx(r.Context(), func(tx *sql.Tx) error {
		if err := s.establish(r.Context(), tx, sess, id); err != nil {
			return err
		}
		sess.SSOState = ""
		sess.SSOCodeVerifier = ""
		sess.Mark()
		return ipam.AddAudit(r.Context(), tx, &id, "login", "Successful SSO login", nil)
	})
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) ssoReady() bool {
	return s.cfg.SSO.Enabled && s.cfg.SSO.Issuer != "" && s.cfg.SSO.ClientID != ""
}

type oidcDocument struct {
	AuthorizationEndpoint string `json:"authorization_endpoint"`
	TokenEndpoint         string `json:"token_endpoint"`
	JWKSURI               string `json:"jwks_uri"`
}

func (s *Server) oidc(ctx context.Context) (oidcDocument, error) {
	var doc oidcDocument
	endpoint := strings.TrimRight(s.cfg.SSO.Issuer, "/") + "/.well-known/openid-configuration"
	err := s.getJSON(ctx, endpoint, &doc)
	return doc, err
}

func (s *Server) getJSON(ctx context.Context, endpoint string, dest any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return errors.New(resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(dest)
}

func (s *Server) postForm(ctx context.Context, endpoint string, form url.Values) ([]byte, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return body, resp.StatusCode, err
}

type jwkSet struct {
	Keys []jwk `json:"keys"`
}

type jwk struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Alg string `json:"alg"`
	N   string `json:"n"`
	E   string `json:"e"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

func (s *Server) jwks(ctx context.Context, endpoint string) (map[string]any, error) {
	var doc jwkSet
	if err := s.getJSON(ctx, endpoint, &doc); err != nil {
		return nil, err
	}
	keys := map[string]any{}
	for i, key := range doc.Keys {
		pub, err := key.public()
		if err != nil {
			continue
		}
		id := key.Kid
		if id == "" {
			id = strconvItoa(i)
		}
		keys[id] = pub
		if key.Kid == "" && len(doc.Keys) == 1 {
			keys[""] = pub
		}
	}
	if len(keys) == 0 {
		return nil, errors.New("no usable jwks keys")
	}
	return keys, nil
}

func (k jwk) public() (any, error) {
	switch k.Kty {
	case "RSA":
		nBytes, err := decodeB64URL(k.N)
		if err != nil {
			return nil, err
		}
		eBytes, err := decodeB64URL(k.E)
		if err != nil {
			return nil, err
		}
		e := 0
		for _, b := range eBytes {
			e = e<<8 + int(b)
		}
		if e == 0 {
			return nil, errors.New("invalid rsa exponent")
		}
		return &rsa.PublicKey{N: new(big.Int).SetBytes(nBytes), E: e}, nil
	case "EC":
		var curve elliptic.Curve
		switch k.Crv {
		case "P-256":
			curve = elliptic.P256()
		case "P-384":
			curve = elliptic.P384()
		case "P-521":
			curve = elliptic.P521()
		default:
			return nil, errors.New("unsupported curve")
		}
		xBytes, err := decodeB64URL(k.X)
		if err != nil {
			return nil, err
		}
		yBytes, err := decodeB64URL(k.Y)
		if err != nil {
			return nil, err
		}
		return &ecdsa.PublicKey{Curve: curve, X: new(big.Int).SetBytes(xBytes), Y: new(big.Int).SetBytes(yBytes)}, nil
	default:
		return nil, errors.New("unsupported key type")
	}
}

func validateIDToken(raw, issuer, clientID string, keys map[string]any) (string, error) {
	claims := jwt.MapClaims{}
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{"RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"}),
		jwt.WithIssuer(issuer),
		jwt.WithAudience(clientID),
		jwt.WithExpirationRequired(),
	)
	_, err := parser.ParseWithClaims(raw, claims, func(token *jwt.Token) (any, error) {
		kid, _ := token.Header["kid"].(string)
		if key, ok := keys[kid]; ok {
			return key, nil
		}
		if kid == "" {
			if key, ok := keys[""]; ok {
				return key, nil
			}
		}
		return nil, errors.New("unknown signing key")
	})
	if err != nil {
		return "", err
	}
	email, _ := claims["email"].(string)
	return strings.ToLower(strings.TrimSpace(email)), nil
}

func decodeB64URL(s string) ([]byte, error) {
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.URLEncoding.DecodeString(s)
}

func publicBase(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	if proto := firstHeader(r, "X-Forwarded-Proto"); proto != "" {
		scheme = proto
	}
	host := r.Host
	if forwarded := firstHeader(r, "X-Forwarded-Host"); forwarded != "" {
		host = forwarded
	}
	return scheme + "://" + host
}

func firstHeader(r *http.Request, name string) string {
	value := strings.TrimSpace(r.Header.Get(name))
	if value == "" {
		return ""
	}
	return strings.TrimSpace(strings.Split(value, ",")[0])
}

func digitsOnly(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func strconvItoa(n int) string { return itoa(n) }
