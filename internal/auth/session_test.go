package auth

import "testing"

func TestSessionRoundTrip(t *testing.T) {
	in := &Session{LoggedIn: true, UserID: 4, UserName: "Ada", UserEmail: "ada@example.com", Permissions: []string{"view_index", "add_device"}}
	raw, err := in.Encode("secret")
	if err != nil {
		t.Fatal(err)
	}
	out, err := DecodeSession("secret", raw)
	if err != nil {
		t.Fatal(err)
	}
	if !out.LoggedIn || out.UserID != 4 || out.UserEmail != "ada@example.com" || len(out.Permissions) != 2 {
		t.Fatalf("decoded session = %+v", out)
	}
	if _, err := DecodeSession("other", raw); err == nil {
		t.Fatal("expected signature failure")
	}
	if _, err := DecodeSession("secret", raw+"x"); err == nil {
		t.Fatal("expected tamper failure")
	}
}
