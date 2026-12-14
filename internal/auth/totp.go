package auth

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/png"
	"strings"
	"time"

	"github.com/pquerna/otp"
	"github.com/pquerna/otp/totp"
)

func NewTOTP(email string) (secret, uri, qrPNG string, err error) {
	if email == "" {
		email = "user"
	}
	key, err := totp.Generate(totp.GenerateOpts{
		Issuer:      "IPAM",
		AccountName: email,
		SecretSize:  20,
		Period:      30,
		Digits:      otp.DigitsSix,
		Algorithm:   otp.AlgorithmSHA1,
	})
	if err != nil {
		return "", "", "", err
	}
	img, err := key.Image(256, 256)
	if err != nil {
		return "", "", "", err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return "", "", "", err
	}
	return key.Secret(), key.String(), base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

func VerifyTOTP(secret, code string) bool {
	if secret == "" || code == "" {
		return false
	}
	ok, err := totp.ValidateCustom(code, secret, time.Now(), totp.ValidateOpts{
		Period:    30,
		Skew:      1,
		Digits:    otp.DigitsSix,
		Algorithm: otp.AlgorithmSHA1,
	})
	return err == nil && ok
}

func GenerateBackupCodes() ([]string, error) {
	codes := make([]string, 10)
	for i := range codes {
		raw, err := TokenURLSafe(8)
		if err != nil {
			return nil, err
		}
		codes[i] = strings.ToUpper(raw)
	}
	return codes, nil
}

func FormatBackupCodes(codes []string) []string {
	out := make([]string, 0, (len(codes)+1)/2)
	for i := 0; i < len(codes); i += 2 {
		if i+1 < len(codes) {
			out = append(out, codes[i]+"  "+codes[i+1])
		} else {
			out = append(out, codes[i])
		}
	}
	return out
}

// ConsumeBackupCode reports whether code matches one stored code and returns the remaining JSON.
// A nil remaining value means no codes are left.
func ConsumeBackupCode(raw, code string) (bool, *string) {
	if strings.TrimSpace(raw) == "" || strings.TrimSpace(code) == "" {
		return false, nil
	}
	var codes []string
	if err := json.Unmarshal([]byte(raw), &codes); err != nil {
		return false, nil
	}
	want := strings.ToUpper(strings.TrimSpace(code))
	idx := -1
	for i, c := range codes {
		if c == want {
			idx = i
			break
		}
	}
	if idx < 0 {
		return false, nil
	}
	codes = append(codes[:idx], codes[idx+1:]...)
	if len(codes) == 0 {
		return true, nil
	}
	encoded, err := json.Marshal(codes)
	if err != nil {
		return false, nil
	}
	s := string(encoded)
	return true, &s
}
