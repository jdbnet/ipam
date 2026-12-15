package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"strings"
)

// HashPassword matches stored passwords: base64(salt)$hex(sha256(salt+password)).
func HashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	return hashWithSalt(base64.StdEncoding.EncodeToString(salt), password), nil
}

func hashWithSalt(salt, password string) string {
	sum := sha256.Sum256([]byte(salt + password))
	return salt + "$" + hex.EncodeToString(sum[:])
}

func VerifyPassword(password, hashed string) bool {
	salt, rest, ok := strings.Cut(hashed, "$")
	if !ok || salt == "" || rest == "" {
		return false
	}
	sum := sha256.Sum256([]byte(salt + password))
	got, err := hex.DecodeString(rest)
	if err != nil {
		return false
	}
	return hmac.Equal(sum[:], got)
}
