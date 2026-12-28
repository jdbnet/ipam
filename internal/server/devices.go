package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

type deviceIP struct {
	ID         int64   `json:"id"`
	IP         string  `json:"ip"`
	Hostname   *string `json:"hostname"`
	Notes      *string `json:"notes"`
	SubnetID   int64   `json:"subnet_id"`
	SubnetName string  `json:"subnet_name"`
	CIDR       string  `json:"cidr"`
	Site       *string `json:"site"`
}

type deviceListIP struct {
	DeviceID   int64   `json:"device_id"`
	ID         int64   `json:"id"`
	IP         string  `json:"ip"`
	Hostname   *string `json:"hostname"`
	Notes      *string `json:"notes"`
	SubnetID   int64   `json:"subnet_id"`
	SubnetName string  `json:"subnet_name"`
	CIDR       string  `json:"cidr"`
	Site       *string `json:"site"`
}

type tagBrief struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

type deviceRow struct {
	ID           int64          `json:"id"`
	Name         string         `json:"name"`
	Description  *string        `json:"description"`
	IPAddresses  []deviceListIP `json:"ip_addresses"`
	Tags         []tagBrief     `json:"tags"`
	CustomFields map[string]any `json:"custom_fields"`
}

func (s *Server) listDevices(w http.ResponseWriter, r *http.Request) {
	tag := r.URL.Query().Get("tag")
	site := r.URL.Query().Get("site")
	var rows *sql.Rows
	var err error
	switch {
	case tag != "":
		rows, err = s.db.QueryContext(r.Context(), `
			SELECT DISTINCT d.id, d.name, d.description
			FROM Device d
			JOIN DeviceTag dtag ON d.id = dtag.device_id
			JOIN Tag t ON dtag.tag_id = t.id
			WHERE t.name = ?
			ORDER BY d.name`, tag)
	case site != "":
		var siteValue any
		if site != "Unassigned" {
			siteValue = site
		}
		rows, err = s.db.QueryContext(r.Context(), `
			SELECT DISTINCT d.id, d.name, d.description
			FROM Device d
			JOIN DeviceIPAddress dia ON d.id = dia.device_id
			JOIN IPAddress ip ON dia.ip_id = ip.id
			JOIN Subnet s ON ip.subnet_id = s.id
			WHERE s.site = ? OR (s.site IS NULL AND ? IS NULL)
			ORDER BY d.name`, siteValue, siteValue)
	default:
		rows, err = s.db.QueryContext(r.Context(), `SELECT id, name, description FROM Device ORDER BY name`)
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	devices := []deviceRow{}
	for rows.Next() {
		var item deviceRow
		var description sql.NullString
		if err := rows.Scan(&item.ID, &item.Name, &description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Description = strPtr(description)
		devices = append(devices, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	if err := s.enrichDevices(r.Context(), s.db, devices); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(devices))
}

func (s *Server) enrichDevices(ctx context.Context, q ipam.Querier, devices []deviceRow) error {
	if len(devices) == 0 {
		return nil
	}
	ids := make([]int64, len(devices))
	index := map[int64]int{}
	for i := range devices {
		ids[i] = devices[i].ID
		index[devices[i].ID] = i
		devices[i].IPAddresses = []deviceListIP{}
		devices[i].Tags = []tagBrief{}
		devices[i].CustomFields = map[string]any{}
	}
	ph := placeholders(len(ids))
	args := idArgs(ids)
	rows, err := q.QueryContext(ctx, `
		SELECT dia.device_id, ip.id, ip.ip, ip.hostname, ip.notes, s.id, s.name, s.cidr, s.site
		FROM DeviceIPAddress dia
		JOIN IPAddress ip ON dia.ip_id = ip.id
		JOIN Subnet s ON ip.subnet_id = s.id
		WHERE dia.device_id IN (`+ph+`)`, args...)
	if err != nil {
		return err
	}
	for rows.Next() {
		var deviceID int64
		var item deviceListIP
		var hostname, notes, site sql.NullString
		if err := rows.Scan(&deviceID, &item.ID, &item.IP, &hostname, &notes, &item.SubnetID, &item.SubnetName, &item.CIDR, &site); err != nil {
			rows.Close()
			return err
		}
		item.DeviceID = deviceID
		item.Hostname = strPtr(hostname)
		item.Notes = strPtr(notes)
		item.Site = strPtr(site)
		devices[index[deviceID]].IPAddresses = append(devices[index[deviceID]].IPAddresses, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	rows, err = q.QueryContext(ctx, `
		SELECT dt.device_id, t.id, t.name, t.color
		FROM DeviceTag dt JOIN Tag t ON dt.tag_id = t.id
		WHERE dt.device_id IN (`+ph+`) ORDER BY t.name`, args...)
	if err != nil {
		return err
	}
	for rows.Next() {
		var deviceID int64
		var tag tagBrief
		if err := rows.Scan(&deviceID, &tag.ID, &tag.Name, &tag.Color); err != nil {
			rows.Close()
			return err
		}
		devices[index[deviceID]].Tags = append(devices[index[deviceID]].Tags, tag)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	rows, err = q.QueryContext(ctx, `SELECT id, custom_fields FROM Device WHERE id IN (`+ph+`)`, args...)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id int64
		var raw sql.NullString
		if err := rows.Scan(&id, &raw); err != nil {
			rows.Close()
			return err
		}
		devices[index[id]].CustomFields = jsonObject(raw)
	}
	err = rows.Err()
	rows.Close()
	return err
}

func (s *Server) getDevice(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name string
	var description sql.NullString
	err := s.db.QueryRowContext(r.Context(), `SELECT name, description FROM Device WHERE id = ?`, id).Scan(&name, &description)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Device not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	ips := []deviceIP{}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT ip.id, ip.ip, ip.hostname, ip.notes, s.id, s.name, s.cidr, s.site
		FROM DeviceIPAddress dia
		JOIN IPAddress ip ON dia.ip_id = ip.id
		JOIN Subnet s ON ip.subnet_id = s.id
		WHERE dia.device_id = ?`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var item deviceIP
		var hostname, notes, site sql.NullString
		if err := rows.Scan(&item.ID, &item.IP, &hostname, &notes, &item.SubnetID, &item.SubnetName, &item.CIDR, &site); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Hostname = strPtr(hostname)
		item.Notes = strPtr(notes)
		item.Site = strPtr(site)
		ips = append(ips, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	tags := []tagBrief{}
	rows, err = s.db.QueryContext(r.Context(), `
		SELECT t.id, t.name, t.color FROM DeviceTag dt JOIN Tag t ON dt.tag_id = t.id
		WHERE dt.device_id = ? ORDER BY t.name`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var tag tagBrief
		if err := rows.Scan(&tag.ID, &tag.Name, &tag.Color); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		tags = append(tags, tag)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	var raw sql.NullString
	if err := s.db.QueryRowContext(r.Context(), `SELECT custom_fields FROM Device WHERE id = ?`, id).Scan(&raw); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "description": strPtr(description),
		"ip_addresses": ips, "tags": tags, "custom_fields": jsonObject(raw),
	})
}

func (s *Server) createDevice(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["name"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Device name is required"})
		return
	}
	name := strVal(body["name"])
	description := ""
	if value, exists := body["description"]; exists && value != nil {
		description = strVal(value)
	}
	user := userFrom(r.Context())
	var id int64
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `INSERT INTO Device (name, description) VALUES (?, ?)`, name, description)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "add_device", "Added device "+name, nil)
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": name, "description": description})
}

func (s *Server) updateDevice(w http.ResponseWriter, r *http.Request) {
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
	var newName string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var currentName string
		var currentDescription sql.NullString
		err := tx.QueryRowContext(r.Context(), `SELECT name, description FROM Device WHERE id = ?`, id).Scan(&currentName, &currentDescription)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Device not found")
		}
		if err != nil {
			return err
		}
		sets := []string{}
		args := []any{}
		newName = currentName
		renamed := false
		described := false
		if value, exists := body["name"]; exists {
			newName = strVal(value)
			if newName != currentName {
				sets = append(sets, "name = ?")
				args = append(args, newName)
				renamed = true
			}
		}
		if value, exists := body["description"]; exists {
			if text, isString := value.(string); isString {
				current := ""
				if currentDescription.Valid {
					current = currentDescription.String
				}
				if !currentDescription.Valid || text != current {
					sets = append(sets, "description = ?")
					args = append(args, text)
					described = true
				}
			}
		}
		if len(sets) == 0 {
			return errString(http.StatusBadRequest, "No changes to apply")
		}
		args = append(args, id)
		if _, err := tx.ExecContext(r.Context(), `UPDATE Device SET `+joinSets(sets)+` WHERE id = ?`, args...); err != nil {
			return err
		}
		if renamed {
			if _, err := tx.ExecContext(r.Context(), `UPDATE IPAddress SET hostname = ? WHERE hostname = ?`, newName, currentName); err != nil {
				return err
			}
			if err := ipam.AddAudit(r.Context(), tx, &user.ID, "rename_device", "Renamed device '"+currentName+"' to '"+newName+"'", nil); err != nil {
				return err
			}
		}
		if described {
			if err := ipam.AddAudit(r.Context(), tx, actorID(user), "edit_device", "Updated description for device '"+newName+"'", nil); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "Device updated successfully",
		"device":  map[string]any{"id": id, "name": newName},
	})
}

func (s *Server) deleteDevice(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	var name string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		deleted, err := ipam.DeleteDevice(r.Context(), tx, id, user.ID)
		if err != nil {
			return err
		}
		if deleted == "" {
			return errString(http.StatusNotFound, "Device not found")
		}
		name = deleted
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "Device deleted successfully",
		"device":  map[string]any{"id": id, "name": name},
	})
}

func (s *Server) addDeviceIP(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["ip_id"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ip_id is required"})
		return
	}
	ipID, okID := intVal(body["ip_id"])
	if !okID {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ip_id is required"})
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		_, err := ipam.AssignIP(r.Context(), tx, deviceID, ipID, user.ID)
		return err
	})
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"message": "IP address added to device successfully", "ip_id": ipID})
}

func (s *Server) removeDeviceIP(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ipID, ok := pathID(w, r, "ipId")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var ip string
		var subnetID int64
		var deviceName string
		err := tx.QueryRowContext(r.Context(), `
			SELECT ip.ip, ip.subnet_id, d.name
			FROM DeviceIPAddress dia
			JOIN IPAddress ip ON dia.ip_id = ip.id
			JOIN Device d ON dia.device_id = d.id
			WHERE dia.device_id = ? AND dia.ip_id = ?`, deviceID, ipID).Scan(&ip, &subnetID, &deviceName)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "IP address not found on device")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM DeviceIPAddress WHERE device_id = ? AND ip_id = ?`, deviceID, ipID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE IPAddress SET hostname = NULL WHERE id = ?`, ipID); err != nil {
			return err
		}
		var subnetName, subnetCIDR sql.NullString
		details := "Removed IP " + ip + " from device " + deviceName
		err = tx.QueryRowContext(r.Context(), `SELECT name, cidr FROM Subnet WHERE id = ?`, subnetID).Scan(&subnetName, &subnetCIDR)
		if err == nil {
			details = "Removed IP " + ip + " (" + subnetName.String + " " + subnetCIDR.String + ") from device " + deviceName
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "device_delete_ip", details, &subnetID)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "IP address removed from device successfully", "ip_id": ipID})
}

func (s *Server) deviceIPHistory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	history, err := ipam.IPHistory(r.Context(), s.db, &id, "")
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items(nonNilSlice(history)))
}

func (s *Server) patchDeviceFields(w http.ResponseWriter, r *http.Request) {
	s.patchFields(w, r, "device", "id")
}

func (s *Server) patchSubnetFields(w http.ResponseWriter, r *http.Request) {
	s.patchFields(w, r, "subnet", "id")
}

func (s *Server) patchFields(w http.ResponseWriter, r *http.Request, entity, param string) {
	id, ok := pathID(w, r, param)
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	submitted := body
	if raw, exists := body["custom_fields"]; exists {
		if obj, isMap := raw.(map[string]any); isMap && len(obj) > 0 {
			submitted = obj
		}
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		return ipam.UpdateCustomFields(r.Context(), tx, entity, id, user.ID, submitted)
	})
	if err != nil {
		s.writeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func joinSets(parts []string) string {
	out := ""
	for i, part := range parts {
		if i > 0 {
			out += ", "
		}
		out += part
	}
	return out
}

func (s *Server) deviceRoutes(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(r.PathValue("path"), "/")
	if len(parts) > 0 && parts[0] == "by-tag" {
		if r.Method != http.MethodGet || len(parts) != 2 || parts[1] == "" {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
			return
		}
		r.SetPathValue("tag", parts[1])
		s.protect("view_devices", s.devicesByTag)(w, r)
		return
	}
	if len(parts) == 0 || parts[0] == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
		return
	}
	if _, err := strconv.ParseInt(parts[0], 10, 64); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
		return
	}
	r.SetPathValue("id", parts[0])
	rest := parts[1:]
	switch {
	case len(rest) == 0 && r.Method == http.MethodGet:
		s.protect("view_device", s.getDevice)(w, r)
	case len(rest) == 0 && r.Method == http.MethodPut:
		s.protect("edit_device", s.updateDevice)(w, r)
	case len(rest) == 0 && r.Method == http.MethodDelete:
		s.protect("delete_device", s.deleteDevice)(w, r)
	case len(rest) == 1 && rest[0] == "ips" && r.Method == http.MethodPost:
		s.protect("add_device_ip", s.addDeviceIP)(w, r)
	case len(rest) == 2 && rest[0] == "ips" && r.Method == http.MethodDelete:
		r.SetPathValue("ipId", rest[1])
		s.protect("remove_device_ip", s.removeDeviceIP)(w, r)
	case len(rest) == 1 && rest[0] == "tags" && r.Method == http.MethodGet:
		s.protect("view_device", s.deviceTags)(w, r)
	case len(rest) == 1 && rest[0] == "tags" && r.Method == http.MethodPost:
		s.protect("assign_device_tag", s.assignDeviceTag)(w, r)
	case len(rest) == 2 && rest[0] == "tags" && r.Method == http.MethodDelete:
		r.SetPathValue("tagId", rest[1])
		s.protect("remove_device_tag", s.removeDeviceTag)(w, r)
	case len(rest) == 1 && rest[0] == "ip-history" && r.Method == http.MethodGet:
		s.protect("view_device", s.deviceIPHistory)(w, r)
	case len(rest) == 1 && rest[0] == "custom-fields" && r.Method == http.MethodPatch:
		s.protect("edit_device", s.patchDeviceFields)(w, r)
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
	}
}
