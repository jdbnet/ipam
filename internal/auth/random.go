package auth

import (
	"crypto/rand"
	"encoding/base64"
)

// TokenURLSafe matches Python secrets.token_urlsafe(n).
func TokenURLSafe(n int) (string, error) {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func NewAPIKey() (string, error) {
	return TokenURLSafe(32)
}
