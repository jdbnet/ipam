package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) listCustomFields(w http.ResponseWriter, r *http.Request) {
	entity := r.PathValue("entity")
	if entity != "device" && entity != "subnet" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid entity type. Must be \"device\" or \"subnet\""})
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT id, entity_type, name, field_key, field_type, required, default_value, help_text, display_order, validation_rules
		FROM CustomFieldDefinition WHERE entity_type = ? ORDER BY display_order, name`, entity)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	fields := []map[string]any{}
	for rows.Next() {
		var id, displayOrder int64
		var entityType, name, fieldKey, fieldType string
		var required bool
		var defaultValue, helpText, rules sql.NullString
		if err := rows.Scan(&id, &entityType, &name, &fieldKey, &fieldType, &required, &defaultValue, &helpText, &displayOrder, &rules); err != nil {
			s.internal(w, err)
			return
		}
		fields = append(fields, map[string]any{
			"id": id, "entity_type": entityType, "name": name, "field_key": fieldKey, "field_type": fieldType,
			"required": required, "default_value": strPtr(defaultValue), "help_text": strPtr(helpText),
			"display_order": displayOrder, "validation_rules": jsonAny(rules),
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(fields))
}

func (s *Server) createCustomField(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if len(body) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Request body is required"})
		return
	}
	for _, key := range []string{"entity_type", "name", "field_key", "field_type"} {
		if _, exists := body[key]; !exists {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": key + " is required"})
			return
		}
	}
	entity := strVal(body["entity_type"])
	if entity != "device" && entity != "subnet" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid entity_type. Must be \"device\" or \"subnet\""})
		return
	}
	rules, err := storedRules(body["validation_rules"])
	if err != nil {
		s.internal(w, err)
		return
	}
	displayOrder := int64(0)
	if value, exists := body["display_order"]; exists {
		parsed, ok := intVal(value)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "display_order must be an integer"})
			return
		}
		displayOrder = parsed
	}
	required := false
	if value, exists := body["required"]; exists {
		required = truthy(value)
	}
	user := userFrom(r.Context())
	var id int64
	err = s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `
			INSERT INTO CustomFieldDefinition
			(entity_type, name, field_key, field_type, required, default_value, help_text, display_order, validation_rules)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			entity, strVal(body["name"]), strVal(body["field_key"]), strVal(body["field_type"]),
			required, dbScalar(body["default_value"]), dbScalar(body["help_text"]), displayOrder, rules)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "add_custom_field", "Added custom field '"+strVal(body["name"])+"' for "+entity, nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Field key \"" + strVal(body["field_key"]) + "\" already exists"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "message": "Custom field created successfully"})
}

func storedRules(value any) (any, error) {
	switch typed := value.(type) {
	case nil:
		return nil, nil
	case string:
		if strings.TrimSpace(typed) == "" {
			return nil, nil
		}
	case map[string]any:
		if len(typed) == 0 {
			return nil, nil
		}
	case []any:
		if len(typed) == 0 {
			return nil, nil
		}
	case bool:
		if !typed {
			return nil, nil
		}
	case json.Number:
		if typed.String() == "0" || typed.String() == "" {
			return nil, nil
		}
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return string(encoded), nil
}

func dbScalar(value any) any {
	if value == nil {
		return nil
	}
	switch typed := value.(type) {
	case string:
		return typed
	case json.Number:
		return typed.String()
	case bool:
		if typed {
			return 1
		}
		return 0
	default:
		return nil
	}
}

func (s *Server) updateCustomField(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if len(body) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Request body is required"})
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var existing int64
		err := tx.QueryRowContext(r.Context(), `SELECT id FROM CustomFieldDefinition WHERE id = ?`, id).Scan(&existing)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Custom field not found")
		}
		if err != nil {
			return err
		}
		sets := []string{}
		args := []any{}
		if value, exists := body["name"]; exists {
			sets = append(sets, "name = ?")
			args = append(args, strVal(value))
		}
		if value, exists := body["field_type"]; exists {
			sets = append(sets, "field_type = ?")
			args = append(args, strVal(value))
		}
		if value, exists := body["required"]; exists {
			sets = append(sets, "required = ?")
			args = append(args, truthy(value))
		}
		if _, exists := body["default_value"]; exists {
			sets = append(sets, "default_value = ?")
			args = append(args, dbScalar(body["default_value"]))
		}
		if _, exists := body["help_text"]; exists {
			sets = append(sets, "help_text = ?")
			args = append(args, dbScalar(body["help_text"]))
		}
		if value, exists := body["display_order"]; exists {
			order, ok := intVal(value)
			if !ok {
				return errString(http.StatusBadRequest, "display_order must be an integer")
			}
			sets = append(sets, "display_order = ?")
			args = append(args, order)
		}
		if _, exists := body["validation_rules"]; exists {
			rules, err := storedRules(body["validation_rules"])
			if err != nil {
				return err
			}
			sets = append(sets, "validation_rules = ?")
			args = append(args, rules)
		}
		if len(sets) == 0 {
			return errString(http.StatusBadRequest, "No changes to apply")
		}
		args = append(args, id)
		if _, err := tx.ExecContext(r.Context(), `UPDATE CustomFieldDefinition SET `+joinSets(sets)+` WHERE id = ?`, args...); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "edit_custom_field", "Updated custom field "+itoa(int(id)), nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Custom field updated successfully"})
}

func (s *Server) deleteCustomField(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var name string
		err := tx.QueryRowContext(r.Context(), `SELECT name FROM CustomFieldDefinition WHERE id = ?`, id).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Custom field not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM CustomFieldDefinition WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "delete_custom_field", "Deleted custom field '"+name+"'", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Custom field deleted successfully"})
}

func (s *Server) reorderCustomFields(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	entity := strVal(body["entity_type"])
	if entity != "device" && entity != "subnet" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid entity_type"})
		return
	}
	orders := map[string]any{}
	if raw, exists := body["field_orders"]; exists && raw != nil {
		parsed, ok := objectMap(raw)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "field_orders must be an object"})
			return
		}
		orders = parsed
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		for key, value := range orders {
			fieldID, ok := intVal(key)
			if !ok {
				return errString(http.StatusBadRequest, "field_orders keys must be ids")
			}
			order, ok := intVal(value)
			if !ok {
				return errString(http.StatusBadRequest, "display order must be an integer")
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE CustomFieldDefinition SET display_order = ? WHERE id = ? AND entity_type = ?`, order, fieldID, entity); err != nil {
				return err
			}
		}
		return ipam.AddAudit(r.Context(), tx, actorID(user), "reorder_custom_fields", "Reordered "+entity+" custom fields", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
