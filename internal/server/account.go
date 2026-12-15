package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) account(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	var totpEnabled, setupComplete, roleRequires sql.NullBool
	var backups sql.NullString
	err := s.db.QueryRowContext(r.Context(), `
		SELECT u.totp_enabled, u.two_fa_setup_complete, u.backup_codes, r.require_2fa
		FROM User u LEFT JOIN Role r ON u.role_id = r.id WHERE u.id = ?`, user.ID).
		Scan(&totpEnabled, &setupComplete, &backups, &roleRequires)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		s.internal(w, err)
		return
	}
	var codes any
	if backups.Valid && backups.String != "" {
		var parsed []string
		if json.Unmarshal([]byte(backups.String), &parsed) == nil {
			codes = auth.FormatBackupCodes(parsed)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":                  map[string]any{"id": user.ID, "name": user.Name, "email": user.Email},
		"totp_enabled":          totpEnabled.Valid && totpEnabled.Bool,
		"two_fa_setup_complete": setupComplete.Valid && setupComplete.Bool,
		"role_requires_2fa":     roleRequires.Valid && roleRequires.Bool,
		"backup_codes":          codes,
	})
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	current := strVal(body["current_password"])
	next := strVal(body["new_password"])
	if current == "" || next == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Current and new password required"})
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var hash string
		if err := tx.QueryRowContext(r.Context(), `SELECT password FROM User WHERE id = ?`, user.ID).Scan(&hash); err != nil {
			return err
		}
		if !auth.VerifyPassword(current, hash) {
			return errString(http.StatusUnauthorized, "Current password is incorrect")
		}
		hashed, err := auth.HashPassword(next)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(r.Context(), `UPDATE User SET password = ? WHERE id = ?`, hashed, user.ID); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, actorID(user), "change_password", "Changed password", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) disable2FA(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var hash string
		var enabled sql.NullBool
		if err := tx.QueryRowContext(r.Context(), `SELECT password, totp_enabled FROM User WHERE id = ?`, user.ID).Scan(&hash, &enabled); err != nil {
			return err
		}
		if !auth.VerifyPassword(strVal(body["password"]), hash) {
			return errString(http.StatusUnauthorized, "Password is incorrect")
		}
		if !enabled.Valid || !enabled.Bool {
			return errString(http.StatusBadRequest, "2FA is not enabled")
		}
		if _, err := tx.ExecContext(r.Context(), `
			UPDATE User SET totp_secret = NULL, totp_enabled = FALSE, backup_codes = NULL, two_fa_setup_complete = FALSE
			WHERE id = ?`, user.ID); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, actorID(user), "disable_2fa", "Disabled two-factor authentication", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) regenerateBackupCodes(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	user := userFrom(r.Context())
	var codes []string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var hash string
		var enabled sql.NullBool
		if err := tx.QueryRowContext(r.Context(), `SELECT password, totp_enabled FROM User WHERE id = ?`, user.ID).Scan(&hash, &enabled); err != nil {
			return err
		}
		if !auth.VerifyPassword(strVal(body["password"]), hash) {
			return errString(http.StatusUnauthorized, "Password is incorrect")
		}
		if !enabled.Valid || !enabled.Bool {
			return errString(http.StatusBadRequest, "2FA is not enabled")
		}
		generated, err := auth.GenerateBackupCodes()
		if err != nil {
			return err
		}
		encoded, err := json.Marshal(generated)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE User SET backup_codes = ? WHERE id = ?`, string(encoded), user.ID); err != nil {
			return err
		}
		codes = generated
		return ipam.AddAudit(r.Context(), tx, actorID(user), "regenerate_backup_codes", "Regenerated two-factor backup codes", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"backup_codes": codes})
}

func (s *Server) info(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"api_version": "3.0",
		"user":        map[string]any{"id": user.ID, "name": user.Name, "email": user.Email},
		"permissions": user.PermissionList(),
		"org":         s.branding(),
	})
}

type plainError struct {
	status int
	msg    string
}

func (e plainError) Error() string { return e.msg }

func errString(status int, message string) error { return plainError{status, message} }

func (s *Server) writePlain(w http.ResponseWriter, err error) {
	var pe plainError
	if errors.As(err, &pe) {
		writeJSON(w, pe.status, map[string]string{"error": pe.msg})
		return
	}
	s.writeErr(w, err)
}
