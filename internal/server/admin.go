package server

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/config"
	"github.com/jdbnet/ipam/internal/ipam"
)

func auditWhere(r *http.Request) (string, []any) {
	clauses := []string{}
	args := []any{}
	if user := strings.TrimSpace(r.URL.Query().Get("user")); user != "" {
		clauses = append(clauses, "u.name LIKE ?")
		args = append(args, "%"+user+"%")
	}
	if action := strings.TrimSpace(r.URL.Query().Get("action")); action != "" {
		clauses = append(clauses, "al.action = ?")
		args = append(args, action)
	}
	if from := strings.TrimSpace(r.URL.Query().Get("from")); from != "" {
		clauses = append(clauses, "al.timestamp >= ?")
		args = append(args, from+" 00:00:00")
	}
	if to := strings.TrimSpace(r.URL.Query().Get("to")); to != "" {
		clauses = append(clauses, "al.timestamp <= ?")
		args = append(args, to+" 23:59:59")
	}
	if len(clauses) == 0 {
		return "", args
	}
	return "WHERE " + strings.Join(clauses, " AND "), args
}

func (s *Server) auditActions(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT DISTINCT action FROM AuditLog ORDER BY action`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	actions := []string{}
	for rows.Next() {
		var action string
		if err := rows.Scan(&action); err != nil {
			s.internal(w, err)
			return
		}
		actions = append(actions, action)
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(actions))
}

func (s *Server) listAudit(w http.ResponseWriter, r *http.Request) {
	where, args := auditWhere(r)
	limit := queryInt(r, "limit", 100)
	offset := queryInt(r, "offset", 0)
	var total int64
	if err := s.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM AuditLog al LEFT JOIN User u ON al.user_id = u.id `+where, args...).Scan(&total); err != nil {
		s.internal(w, err)
		return
	}
	queryArgs := append(append([]any{}, args...), limit, offset)
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT al.id, al.user_id, u.name, al.action, al.details, al.subnet_id, al.timestamp
		FROM AuditLog al LEFT JOIN User u ON al.user_id = u.id `+where+`
		ORDER BY al.timestamp DESC LIMIT ? OFFSET ?`, queryArgs...)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	logs := []map[string]any{}
	for rows.Next() {
		var id int64
		var userID, subnetID sql.NullInt64
		var userName, details sql.NullString
		var action string
		var timestamp sql.NullTime
		if err := rows.Scan(&id, &userID, &userName, &action, &details, &subnetID, &timestamp); err != nil {
			s.internal(w, err)
			return
		}
		logs = append(logs, map[string]any{
			"id": id, "user_id": intPtr(userID), "user_name": strPtr(userName), "action": action,
			"details": strPtr(details), "subnet_id": intPtr(subnetID), "timestamp": timePtr(timestamp),
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": logs, "total": total})
}

func (s *Server) exportAudit(w http.ResponseWriter, r *http.Request) {
	where, args := auditWhere(r)
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT al.timestamp, u.name, al.action, al.details, s.name
		FROM AuditLog al
		LEFT JOIN User u ON al.user_id = u.id
		LEFT JOIN Subnet s ON al.subnet_id = s.id `+where+`
		ORDER BY al.timestamp DESC`, args...)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	out := [][]string{{"Timestamp", "User", "Action", "Details", "Subnet"}}
	for rows.Next() {
		var timestamp sql.NullTime
		var user, action, details, subnet sql.NullString
		if err := rows.Scan(&timestamp, &user, &action, &details, &subnet); err != nil {
			s.internal(w, err)
			return
		}
		stamp := ""
		if timestamp.Valid {
			stamp = timeString(timestamp.Time)
		}
		out = append(out, []string{stamp, nullText(user), nullText(action), nullText(details), nullText(subnet)})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeCSV(w, "audit_log.csv", out)
}

func nullText(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return value.String
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT u.id, u.name, u.email, r.id, r.name
		FROM User u LEFT JOIN Role r ON u.role_id = r.id
		ORDER BY u.name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	users := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, email string
		var roleID sql.NullInt64
		var roleName sql.NullString
		if err := rows.Scan(&id, &name, &email, &roleID, &roleName); err != nil {
			s.internal(w, err)
			return
		}
		users = append(users, map[string]any{
			"id": id, "name": name, "email": email, "role_id": intPtr(roleID), "role_name": strPtr(roleName),
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(users))
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	name := strings.TrimSpace(strVal(body["name"]))
	email := strings.TrimSpace(strVal(body["email"]))
	password := strVal(body["password"])
	if name == "" || email == "" || password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name, email, and password required"})
		return
	}
	var roleID any
	if raw, exists := body["role_id"]; exists && raw != nil {
		parsed, ok := intVal(raw)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "role_id must be an integer"})
			return
		}
		roleID = parsed
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		s.internal(w, err)
		return
	}
	actor := userFrom(r.Context())
	var id int64
	err = s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `INSERT INTO User (name, email, password, role_id) VALUES (?, ?, ?, ?)`, name, email, hash, roleID)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "add_user", "Added user '"+name+"' ("+email+")", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Email already exists"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) updateUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	actor := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var currentName, currentEmail string
		err := tx.QueryRowContext(r.Context(), `SELECT name, email FROM User WHERE id = ?`, id).Scan(&currentName, &currentEmail)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "User not found")
		}
		if err != nil {
			return err
		}
		if value, exists := body["name"]; exists {
			if _, err := tx.ExecContext(r.Context(), `UPDATE User SET name = ? WHERE id = ?`, strings.TrimSpace(strVal(value)), id); err != nil {
				return err
			}
		}
		if value, exists := body["email"]; exists {
			if _, err := tx.ExecContext(r.Context(), `UPDATE User SET email = ? WHERE id = ?`, strings.TrimSpace(strVal(value)), id); err != nil {
				return err
			}
		}
		if value, exists := body["password"]; exists && truthy(value) {
			hash, err := auth.HashPassword(strVal(value))
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE User SET password = ? WHERE id = ?`, hash, id); err != nil {
				return err
			}
		}
		if raw, exists := body["role_id"]; exists {
			var role any
			if raw != nil {
				parsed, ok := intVal(raw)
				if !ok {
					return errString(http.StatusBadRequest, "role_id must be an integer")
				}
				role = parsed
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE User SET role_id = ? WHERE id = ?`, role, id); err != nil {
				return err
			}
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "edit_user", "Updated user '"+currentName+"' ("+currentEmail+")", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Email already exists"})
		return
	}
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	if user := userFrom(r.Context()); user != nil && user.ID == id {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Cannot delete your own account"})
		return
	}
	actor := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var name, email string
		err := tx.QueryRowContext(r.Context(), `SELECT name, email FROM User WHERE id = ?`, id).Scan(&name, &email)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "User not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM User WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "delete_user", "Deleted user '"+name+"' ("+email+")", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) listRoles(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, description, require_2fa FROM Role ORDER BY name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	roles := []map[string]any{}
	for rows.Next() {
		var id int64
		var name string
		var description sql.NullString
		var require sql.NullBool
		if err := rows.Scan(&id, &name, &description, &require); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		roles = append(roles, map[string]any{
			"id": id, "name": name, "description": strPtr(description),
			"require_2fa": require.Valid && require.Bool, "permissions": []map[string]any{},
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	for i, role := range roles {
		id, _ := role["id"].(int64)
		permRows, err := s.db.QueryContext(r.Context(), `
			SELECT p.id, p.name, p.description, p.category
			FROM RolePermission rp JOIN Permission p ON rp.permission_id = p.id
			WHERE rp.role_id = ?`, id)
		if err != nil {
			s.internal(w, err)
			return
		}
		perms := []map[string]any{}
		for permRows.Next() {
			var permID int64
			var permName string
			var permDescription, category sql.NullString
			if err := permRows.Scan(&permID, &permName, &permDescription, &category); err != nil {
				permRows.Close()
				s.internal(w, err)
				return
			}
			perms = append(perms, map[string]any{
				"id": permID, "name": permName, "description": strPtr(permDescription), "category": strPtr(category),
			})
		}
		if err := permRows.Err(); err != nil {
			permRows.Close()
			s.internal(w, err)
			return
		}
		permRows.Close()
		roles[i]["permissions"] = perms
	}
	writeJSON(w, http.StatusOK, items(roles))
}

func (s *Server) createRole(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	name := strings.TrimSpace(strVal(body["name"]))
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name required"})
		return
	}
	description := strings.TrimSpace(strVal(body["description"]))
	ids := intList(body["permission_ids"])
	actor := userFrom(r.Context())
	var id int64
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `INSERT INTO Role (name, description) VALUES (?, ?)`, name, description)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		for _, permID := range ids {
			if _, err := tx.ExecContext(r.Context(), `INSERT INTO RolePermission (role_id, permission_id) VALUES (?, ?)`, id, permID); err != nil {
				return err
			}
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "add_role", "Added role '"+name+"'", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Role already exists"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *Server) updateRole(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	actor := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var roleName string
		err := tx.QueryRowContext(r.Context(), `SELECT name FROM Role WHERE id = ?`, id).Scan(&roleName)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Role not found")
		}
		if err != nil {
			return err
		}
		if value, exists := body["name"]; exists {
			roleName = strings.TrimSpace(strVal(value))
			if _, err := tx.ExecContext(r.Context(), `UPDATE Role SET name = ? WHERE id = ?`, roleName, id); err != nil {
				return err
			}
		}
		if value, exists := body["description"]; exists {
			if _, err := tx.ExecContext(r.Context(), `UPDATE Role SET description = ? WHERE id = ?`, strVal(value), id); err != nil {
				return err
			}
		}
		if _, exists := body["require_2fa"]; exists {
			if _, err := tx.ExecContext(r.Context(), `UPDATE Role SET require_2fa = ? WHERE id = ?`, truthy(body["require_2fa"]), id); err != nil {
				return err
			}
		}
		if raw, exists := body["permission_ids"]; exists {
			if _, err := tx.ExecContext(r.Context(), `DELETE FROM RolePermission WHERE role_id = ?`, id); err != nil {
				return err
			}
			for _, permID := range intList(raw) {
				if _, err := tx.ExecContext(r.Context(), `INSERT INTO RolePermission (role_id, permission_id) VALUES (?, ?)`, id, permID); err != nil {
					return err
				}
			}
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "edit_role", "Updated role '"+roleName+"'", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Role already exists"})
		return
	}
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) deleteRole(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	actor := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var name string
		err := tx.QueryRowContext(r.Context(), `SELECT name FROM Role WHERE id = ?`, id).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Role not found")
		}
		if err != nil {
			return err
		}
		var count int64
		if err := tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM User WHERE role_id = ?`, id).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			return errString(http.StatusBadRequest, "Role is assigned to users")
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM RolePermission WHERE role_id = ?`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM Role WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, actorID(actor), "delete_role", "Deleted role '"+name+"'", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) listPermissions(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, description, category FROM Permission ORDER BY category, name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	perms := []map[string]any{}
	for rows.Next() {
		var id int64
		var name string
		var description, category sql.NullString
		if err := rows.Scan(&id, &name, &description, &category); err != nil {
			s.internal(w, err)
			return
		}
		perms = append(perms, map[string]any{
			"id": id, "name": name, "description": strPtr(description), "category": strPtr(category),
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(perms))
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	s.orgMu.RLock()
	name, logo, accent := s.orgName, s.orgLogo, s.accent
	s.orgMu.RUnlock()
	if strings.TrimSpace(accent) == "" {
		accent = config.DefaultAccent
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"org_name": name, "org_logo": logo, "accent_color": accent,
	})
}

func (s *Server) updateSettings(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	name := strings.TrimSpace(strVal(body["org_name"]))
	logo := strings.TrimSpace(strVal(body["org_logo"]))
	accent := strings.TrimSpace(strVal(body["accent_color"]))
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		if err := ipam.SetSetting(r.Context(), tx, ipam.SettingOrgName, name); err != nil {
			return err
		}
		if err := ipam.SetSetting(r.Context(), tx, ipam.SettingOrgLogo, logo); err != nil {
			return err
		}
		if err := ipam.SetSetting(r.Context(), tx, ipam.SettingAccent, accent); err != nil {
			return err
		}
		label := name
		if label == "" {
			label = "(default)"
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "update_settings", "Updated organisation settings (name: "+label+")", nil)
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	s.setOrg(name, logo, accent)
	shown := accent
	if shown == "" {
		shown = config.DefaultAccent
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"org_name": name, "org_logo": logo, "accent_color": shown, "org": s.branding(),
	})
}
