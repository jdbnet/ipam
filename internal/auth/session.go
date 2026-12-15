package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
)

type Session struct {
	LoggedIn        bool     `json:"logged_in,omitempty"`
	UserID          int64    `json:"user_id,omitempty"`
	UserName        string   `json:"user_name,omitempty"`
	UserEmail       string   `json:"user_email,omitempty"`
	Permissions     []string `json:"permissions,omitempty"`
	PendingUserID   int64    `json:"pending_user_id,omitempty"`
	PendingEmail    string   `json:"pending_email,omitempty"`
	TempTOTPSecret  string   `json:"temp_totp_secret,omitempty"`
	SSOState        string   `json:"sso_state,omitempty"`
	SSOCodeVerifier string   `json:"sso_code_verifier,omitempty"`

	dirty bool
	clear bool
}

func (s *Session) Dirty() bool { return s != nil && s.dirty }

func (s *Session) Mark() {
	if s != nil {
		s.dirty = true
	}
}

func (s *Session) Clear() {
	if s == nil {
		return
	}
	*s = Session{dirty: true, clear: true}
}

func (s *Session) Cleared() bool { return s != nil && s.clear }

func (s *Session) Encode(secret string) (string, error) {
	payload, err := json.Marshal(s)
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(payload)
	return base64.RawURLEncoding.EncodeToString(payload) + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func DecodeSession(secret, raw string) (*Session, error) {
	payloadB64, macB64, ok := strings.Cut(raw, ".")
	if !ok {
		return nil, errors.New("malformed session")
	}
	payload, err := base64.RawURLEncoding.DecodeString(payloadB64)
	if err != nil {
		return nil, err
	}
	got, err := base64.RawURLEncoding.DecodeString(macB64)
	if err != nil {
		return nil, err
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(payload)
	if !hmac.Equal(mac.Sum(nil), got) {
		return nil, errors.New("bad session signature")
	}
	var sess Session
	if err := json.Unmarshal(payload, &sess); err != nil {
		return nil, err
	}
	return &sess, nil
}
