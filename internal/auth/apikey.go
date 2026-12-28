package auth

import (
	"crypto/sha256"
	"encoding/hex"
)

// HashAPIKey is the stored form of an API key. Keys are long and random, so a
// plain SHA-256 is enough, and it lets a key be found by its hash.
func HashAPIKey(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

// APIKeyHint is the masked form shown in lists, kept because the key cannot be
// recovered from its hash.
func APIKeyHint(key string) string {
	if len(key) <= 4 {
		return "••••"
	}
	return "••••" + key[len(key)-4:]
}
