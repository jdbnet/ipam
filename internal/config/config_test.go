package config

import "testing"

func TestCheckSecretKey(t *testing.T) {
	for _, key := range []string{"", "  ", "changeme", "your_secret_key"} {
		if (Config{SecretKey: key}).CheckSecretKey() == nil {
			t.Errorf("%q was accepted", key)
		}
	}
	if err := (Config{SecretKey: "3f9c1d7a5b2e"}).CheckSecretKey(); err != nil {
		t.Error(err)
	}
}
