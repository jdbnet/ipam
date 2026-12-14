package ipam

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

func UpdateCustomFields(ctx context.Context, q Querier, entityType string, entityID, userID int64, submitted map[string]any) error {
	table := "Device"
	if entityType == "subnet" {
		table = "Subnet"
	} else if entityType != "device" {
		return E(400, "Invalid entity_type")
	}
	rows, err := q.QueryContext(ctx, `
		SELECT field_key, name, field_type, required, validation_rules
		FROM CustomFieldDefinition WHERE entity_type = ?`, entityType)
	if err != nil {
		return err
	}
	type defRow struct {
		key   string
		field FieldDef
	}
	var defs []defRow
	for rows.Next() {
		var key, name, fieldType string
		var required bool
		var rules sql.NullString
		if err := rows.Scan(&key, &name, &fieldType, &required, &rules); err != nil {
			rows.Close()
			return err
		}
		defs = append(defs, defRow{key: key, field: FieldDef{
			Name: name, FieldType: fieldType, Required: required, Rules: decodeRules(rules),
		}})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	values := map[string]any{}
	var errs []string
	for _, def := range defs {
		submittedValue, ok := submitted[def.key]
		if !ok {
			submittedValue = ""
		}
		if str, isString := submittedValue.(string); isString && str == "" && !def.field.Required {
			continue
		}
		valid, msg := ValidateCustomField(def.field, submittedValue)
		if !valid {
			errs = append(errs, msg)
			continue
		}
		parsed := ParseCustomField(def.field.FieldType, submittedValue)
		if parsed != nil {
			values[def.key] = parsed
		}
	}
	if len(errs) > 0 {
		return E(400, strings.Join(errs, "; "))
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return err
	}
	if _, err := q.ExecContext(ctx, `UPDATE `+table+` SET custom_fields = ? WHERE id = ?`, string(encoded), entityID); err != nil {
		return err
	}
	return AddAudit(ctx, q, &userID, "update_"+entityType+"_custom_fields", "Updated custom fields for "+entityType+" "+itoa(entityID), nil)
}

func decodeRules(raw sql.NullString) map[string]any {
	if !raw.Valid || strings.TrimSpace(raw.String) == "" {
		return map[string]any{}
	}
	var rules map[string]any
	if err := json.Unmarshal([]byte(raw.String), &rules); err != nil || rules == nil {
		return map[string]any{}
	}
	return rules
}

func itoa(n int64) string {
	return pythonStr(n)
}

func AssignTag(ctx context.Context, q Querier, deviceID, tagID, userID int64) error {
	name, err := deviceName(ctx, q, deviceID)
	if err != nil {
		return err
	}
	if name == "" {
		return E(404, "Device not found")
	}
	var tagName string
	err = q.QueryRowContext(ctx, `SELECT name FROM Tag WHERE id = ?`, tagID).Scan(&tagName)
	if errors.Is(err, sql.ErrNoRows) {
		return E(404, "Tag not found")
	}
	if err != nil {
		return err
	}
	var existing int64
	err = q.QueryRowContext(ctx, `SELECT id FROM DeviceTag WHERE device_id = ? AND tag_id = ?`, deviceID, tagID).Scan(&existing)
	if err == nil {
		return E(400, "Tag already assigned")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err := q.ExecContext(ctx, `INSERT INTO DeviceTag (device_id, tag_id) VALUES (?, ?)`, deviceID, tagID); err != nil {
		return err
	}
	return AddAudit(ctx, q, &userID, "assign_device_tag", "Assigned tag '"+tagName+"' to device '"+name+"'", nil)
}

func RemoveTag(ctx context.Context, q Querier, deviceID, tagID, userID int64) error {
	name, err := deviceName(ctx, q, deviceID)
	if err != nil {
		return err
	}
	if name == "" {
		return E(404, "Device not found")
	}
	var tagName string
	err = q.QueryRowContext(ctx, `SELECT name FROM Tag WHERE id = ?`, tagID).Scan(&tagName)
	if errors.Is(err, sql.ErrNoRows) {
		return E(404, "Tag not found")
	}
	if err != nil {
		return err
	}
	var existing int64
	err = q.QueryRowContext(ctx, `SELECT id FROM DeviceTag WHERE device_id = ? AND tag_id = ?`, deviceID, tagID).Scan(&existing)
	if errors.Is(err, sql.ErrNoRows) {
		return E(404, "Tag not assigned")
	}
	if err != nil {
		return err
	}
	if _, err := q.ExecContext(ctx, `DELETE FROM DeviceTag WHERE device_id = ? AND tag_id = ?`, deviceID, tagID); err != nil {
		return err
	}
	return AddAudit(ctx, q, &userID, "remove_device_tag", "Removed tag '"+tagName+"' from device '"+name+"'", nil)
}
