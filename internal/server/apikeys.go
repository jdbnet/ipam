package server

import (
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/jdbnet/ipam/internal/auth"
)

type apiKeyRow struct {
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	RoleID    *int64  `json:"role_id"`
	RoleName  *string `json:"role_name"`
	Hint      string  `json:"hint"`
	CreatedAt string  `json:"created_at"`
}

func (s *Server) listAPIKeys(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT k.id, k.name, k.token, k.role_id, r.name, k.created_at
		FROM ApiKey k
		LEFT JOIN Role r ON k.role_id = r.id
		ORDER BY k.name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	keys := []apiKeyRow{}
	for rows.Next() {
		var row apiKeyRow
		var token string
		var roleID sql.NullInt64
		var roleName sql.NullString
		var created time.Time
		if err := rows.Scan(&row.ID, &row.Name, &token, &roleID, &roleName, &created); err != nil {
			s.internal(w, err)
			return
		}
		row.RoleID = intPtr(roleID)
		row.RoleName = strPtr(roleName)
		row.Hint = keyHint(token)
		row.CreatedAt = created.UTC().Format(time.RFC3339)
		keys = append(keys, row)
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	roleRows, err := s.db.QueryContext(r.Context(), `SELECT id, name FROM Role ORDER BY name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer roleRows.Close()
	roles := []map[string]any{}
	for roleRows.Next() {
		var id int64
		var name string
		if err := roleRows.Scan(&id, &name); err != nil {
			s.internal(w, err)
			return
		}
		roles = append(roles, map[string]any{"id": id, "name": name})
	}
	if err := roleRows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": keys, "roles": roles})
}

func (s *Server) createAPIKey(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	name, roleID, ok := s.apiKeyInput(w, body)
	if !ok {
		return
	}
	token, err := auth.NewAPIKey()
	if err != nil {
		s.internal(w, err)
		return
	}
	res, err := s.db.ExecContext(r.Context(), `INSERT INTO ApiKey (name, token, role_id) VALUES (?, ?, ?)`, name, token, roleID)
	if err != nil {
		s.internal(w, err)
		return
	}
	id, err := res.LastInsertId()
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": name, "role_id": roleID, "api_key": token})
}

func (s *Server) updateAPIKey(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	name, roleID, ok := s.apiKeyInput(w, body)
	if !ok {
		return
	}
	res, err := s.db.ExecContext(r.Context(), `UPDATE ApiKey SET name = ?, role_id = ? WHERE id = ?`, name, roleID, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "API key not found"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) regenerateAPIKey(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	token, err := auth.NewAPIKey()
	if err != nil {
		s.internal(w, err)
		return
	}
	res, err := s.db.ExecContext(r.Context(), `UPDATE ApiKey SET token = ? WHERE id = ?`, token, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "API key not found"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"api_key": token})
}

func (s *Server) deleteAPIKey(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if _, err := s.db.ExecContext(r.Context(), `DELETE FROM ApiKey WHERE id = ?`, id); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) apiKeyInput(w http.ResponseWriter, body map[string]any) (string, int64, bool) {
	name := strings.TrimSpace(strVal(body["name"]))
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name is required"})
		return "", 0, false
	}
	roleID, ok := intVal(body["role_id"])
	if !ok || roleID <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "role_id is required"})
		return "", 0, false
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM Role WHERE id = ?`, roleID).Scan(&exists); err != nil {
		s.internal(w, err)
		return "", 0, false
	}
	if exists == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Role not found"})
		return "", 0, false
	}
	return name, roleID, true
}

func keyHint(token string) string {
	if len(token) <= 4 {
		return "••••"
	}
	return "••••" + token[len(token)-4:]
}
