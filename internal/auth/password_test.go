package auth

import "testing"

func TestPasswordVector(t *testing.T) {
	const hashed = "AAECAwQFBgcICQoLDA0ODw==$a69cfa8847fb6f2c649b9e45dcd8d30d710734523a2968cf40b18ad39179d849"
	if !VerifyPassword("password", hashed) {
		t.Fatal("expected the stored hash of password to verify")
	}
	if VerifyPassword("Password", hashed) {
		t.Fatal("password comparison should be case sensitive")
	}
	if VerifyPassword("password", "not-a-hash") {
		t.Fatal("malformed hash should not verify")
	}
}

func TestHashRoundTrip(t *testing.T) {
	hashed, err := HashPassword("s3cret")
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword("s3cret", hashed) {
		t.Fatal("fresh hash did not verify")
	}
	if VerifyPassword("other", hashed) {
		t.Fatal("wrong password verified")
	}
}
