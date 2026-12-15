package server

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) listTags(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, color, description, created_at FROM Tag ORDER BY name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	tags := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, color string
		var description sql.NullString
		var created sql.NullTime
		if err := rows.Scan(&id, &name, &color, &description, &created); err != nil {
			s.internal(w, err)
			return
		}
		var count int64
		if err := s.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM DeviceTag WHERE tag_id = ?`, id).Scan(&count); err != nil {
			s.internal(w, err)
			return
		}
		tags = append(tags, map[string]any{
			"id": id, "name": name, "color": color, "description": strPtr(description),
			"created_at": timePtr(created), "device_count": count,
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(tags))
}

func (s *Server) createTag(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["name"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Tag name is required"})
		return
	}
	name := strings.TrimSpace(strVal(body["name"]))
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Tag name cannot be empty"})
		return
	}
	color := "#6B7280"
	if value, exists := body["color"]; exists {
		color = strVal(value)
	}
	description := ""
	if value, exists := body["description"]; exists && value != nil {
		description = strVal(value)
	}
	user := userFrom(r.Context())
	var id int64
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `INSERT INTO Tag (name, color, description) VALUES (?, ?, ?)`, name, color, description)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "add_tag", "Added tag '"+name+"'", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Tag name already exists"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": name, "color": color, "description": description})
}

func (s *Server) getTag(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name, color string
	var description sql.NullString
	var created sql.NullTime
	err := s.db.QueryRowContext(r.Context(), `SELECT name, color, description, created_at FROM Tag WHERE id = ?`, id).
		Scan(&name, &color, &description, &created)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Tag not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT d.id, d.name, d.description
		FROM DeviceTag dtag JOIN Device d ON dtag.device_id = d.id
		WHERE dtag.tag_id = ? ORDER BY d.name`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	devices := []map[string]any{}
	for rows.Next() {
		var deviceID int64
		var deviceName string
		var deviceDescription sql.NullString
		if err := rows.Scan(&deviceID, &deviceName, &deviceDescription); err != nil {
			s.internal(w, err)
			return
		}
		devices = append(devices, map[string]any{"id": deviceID, "name": deviceName, "description": strPtr(deviceDescription)})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "color": color, "description": strPtr(description),
		"created_at": timePtr(created), "devices": devices,
	})
}

func (s *Server) updateTag(w http.ResponseWriter, r *http.Request) {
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
		var currentName, currentColor string
		var currentDescription sql.NullString
		err := tx.QueryRowContext(r.Context(), `SELECT name, color, description FROM Tag WHERE id = ?`, id).
			Scan(&currentName, &currentColor, &currentDescription)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Tag not found")
		}
		if err != nil {
			return err
		}
		sets := []string{}
		args := []any{}
		if value, exists := body["name"]; exists {
			next := strings.TrimSpace(strVal(value))
			if next != currentName {
				if next == "" {
					return errString(http.StatusBadRequest, "Tag name cannot be empty")
				}
				sets = append(sets, "name = ?")
				args = append(args, next)
			}
		}
		if value, exists := body["color"]; exists && strVal(value) != currentColor {
			sets = append(sets, "color = ?")
			args = append(args, strVal(value))
		}
		currentDesc := ""
		if currentDescription.Valid {
			currentDesc = currentDescription.String
		}
		if value, exists := body["description"]; exists && strVal(value) != currentDesc {
			sets = append(sets, "description = ?")
			args = append(args, strVal(value))
		}
		if len(sets) == 0 {
			return errString(http.StatusBadRequest, "No changes to apply")
		}
		args = append(args, id)
		if _, err := tx.ExecContext(r.Context(), `UPDATE Tag SET `+joinSets(sets)+` WHERE id = ?`, args...); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "edit_tag", "Updated tag '"+currentName+"'", nil)
	})
	if isDuplicate(err) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Tag name already exists"})
		return
	}
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Tag updated successfully"})
}

func (s *Server) deleteTag(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var name string
		err := tx.QueryRowContext(r.Context(), `SELECT name FROM Tag WHERE id = ?`, id).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Tag not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM Tag WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "delete_tag", "Deleted tag '"+name+"'", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Tag deleted successfully"})
}

func (s *Server) deviceTags(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name string
	err := s.db.QueryRowContext(r.Context(), `SELECT name FROM Device WHERE id = ?`, id).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Device not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT t.id, t.name, t.color, t.description, dt.created_at
		FROM DeviceTag dt JOIN Tag t ON dt.tag_id = t.id
		WHERE dt.device_id = ? ORDER BY t.name`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	tags := []map[string]any{}
	for rows.Next() {
		var tagID int64
		var tagName, color string
		var description sql.NullString
		var created sql.NullTime
		if err := rows.Scan(&tagID, &tagName, &color, &description, &created); err != nil {
			s.internal(w, err)
			return
		}
		tags = append(tags, map[string]any{
			"id": tagID, "name": tagName, "color": color,
			"description": strPtr(description), "created_at": timePtr(created),
		})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(tags))
}

func (s *Server) assignDeviceTag(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["tag_id"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "tag_id is required"})
		return
	}
	tagID, okID := intVal(body["tag_id"])
	if !okID {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "tag_id is required"})
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		return ipam.AssignTag(r.Context(), tx, deviceID, tagID, user.ID)
	})
	if err != nil {
		var oe *ipam.Error
		if errors.As(err, &oe) && strings.Contains(strings.ToLower(oe.Message), "already assigned") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Tag already assigned to device"})
			return
		}
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Tag assigned successfully"})
}

func (s *Server) removeDeviceTag(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	tagID, ok := pathID(w, r, "tagId")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		return ipam.RemoveTag(r.Context(), tx, deviceID, tagID, user.ID)
	})
	if err != nil {
		var oe *ipam.Error
		if errors.As(err, &oe) && strings.Contains(strings.ToLower(oe.Message), "not assigned") {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Tag not assigned to device"})
			return
		}
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Tag removed successfully"})
}

func (s *Server) devicesByTag(w http.ResponseWriter, r *http.Request) {
	ident := r.PathValue("tag")
	simple := r.URL.Query().Get("format") == "simple"
	var tagName string
	var query string
	var arg any
	if id, err := strconv.ParseInt(ident, 10, 64); err == nil {
		err = s.db.QueryRowContext(r.Context(), `SELECT name FROM Tag WHERE id = ?`, id).Scan(&tagName)
		if errors.Is(err, sql.ErrNoRows) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Tag not found"})
			return
		}
		if err != nil {
			s.internal(w, err)
			return
		}
		arg = id
		if simple {
			query = `SELECT d.id, d.name, '' FROM DeviceTag dtag JOIN Device d ON dtag.device_id = d.id WHERE dtag.tag_id = ? ORDER BY d.name`
		} else {
			query = `SELECT d.id, d.name, d.description FROM DeviceTag dtag JOIN Device d ON dtag.device_id = d.id WHERE dtag.tag_id = ? ORDER BY d.name`
		}
	} else {
		tagName = ident
		arg = tagName
		if simple {
			query = `SELECT d.id, d.name, '' FROM DeviceTag dtag JOIN Device d ON dtag.device_id = d.id JOIN Tag t ON dtag.tag_id = t.id WHERE t.name = ? ORDER BY d.name`
		} else {
			query = `SELECT d.id, d.name, d.description FROM DeviceTag dtag JOIN Device d ON dtag.device_id = d.id JOIN Tag t ON dtag.tag_id = t.id WHERE t.name = ? ORDER BY d.name`
		}
	}
	rows, err := s.db.QueryContext(r.Context(), query, arg)
	if err != nil {
		s.internal(w, err)
		return
	}
	type found struct {
		id          int64
		name        string
		description sql.NullString
	}
	foundDevices := []found{}
	for rows.Next() {
		var item found
		if err := rows.Scan(&item.id, &item.name, &item.description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		foundDevices = append(foundDevices, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	if len(foundDevices) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"items": []any{}, "meta": map[string]any{"tag_name": tagName, "count": 0}})
		return
	}
	if simple {
		out := []map[string]string{}
		for _, device := range foundDevices {
			var ip sql.NullString
			err := s.db.QueryRowContext(r.Context(), `
				SELECT ip.ip FROM DeviceIPAddress dia JOIN IPAddress ip ON dia.ip_id = ip.id
				WHERE dia.device_id = ? ORDER BY INET_ATON(ip.ip) LIMIT 1`, device.id).Scan(&ip)
			if errors.Is(err, sql.ErrNoRows) || !ip.Valid || ip.String == "" {
				continue
			}
			if err != nil {
				s.internal(w, err)
				return
			}
			out = append(out, map[string]string{"device": device.name, "ip": ip.String})
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	itemsOut := []map[string]any{}
	for _, device := range foundDevices {
		ipRows, err := s.db.QueryContext(r.Context(), `
			SELECT ip.id, ip.ip, ip.hostname, ip.notes, s.id, s.name, s.cidr, s.site
			FROM DeviceIPAddress dia
			JOIN IPAddress ip ON dia.ip_id = ip.id
			JOIN Subnet s ON ip.subnet_id = s.id
			WHERE dia.device_id = ?`, device.id)
		if err != nil {
			s.internal(w, err)
			return
		}
		addresses := []deviceIP{}
		for ipRows.Next() {
			var item deviceIP
			var hostname, notes, site sql.NullString
			if err := ipRows.Scan(&item.ID, &item.IP, &hostname, &notes, &item.SubnetID, &item.SubnetName, &item.CIDR, &site); err != nil {
				ipRows.Close()
				s.internal(w, err)
				return
			}
			item.Hostname = strPtr(hostname)
			item.Notes = strPtr(notes)
			item.Site = strPtr(site)
			addresses = append(addresses, item)
		}
		if err := ipRows.Err(); err != nil {
			ipRows.Close()
			s.internal(w, err)
			return
		}
		ipRows.Close()
		tagRows, err := s.db.QueryContext(r.Context(), `
			SELECT t.id, t.name, t.color FROM DeviceTag dtag JOIN Tag t ON dtag.tag_id = t.id
			WHERE dtag.device_id = ? ORDER BY t.name`, device.id)
		if err != nil {
			s.internal(w, err)
			return
		}
		tags := []tagBrief{}
		for tagRows.Next() {
			var tag tagBrief
			if err := tagRows.Scan(&tag.ID, &tag.Name, &tag.Color); err != nil {
				tagRows.Close()
				s.internal(w, err)
				return
			}
			tags = append(tags, tag)
		}
		if err := tagRows.Err(); err != nil {
			tagRows.Close()
			s.internal(w, err)
			return
		}
		tagRows.Close()
		itemsOut = append(itemsOut, map[string]any{
			"id": device.id, "name": device.name, "description": strPtr(device.description),
			"ip_addresses": addresses, "tags": tags,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": itemsOut,
		"meta":  map[string]any{"tag_name": tagName, "count": len(itemsOut)},
	})
}
