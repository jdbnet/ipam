package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sort"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

type rackDevice struct {
	ID               int64   `json:"id"`
	PositionU        int64   `json:"position_u"`
	Side             string  `json:"side"`
	DeviceID         *int64  `json:"device_id"`
	NonnetDeviceName *string `json:"nonnet_device_name"`
	DeviceName       *string `json:"device_name"`
}

type rackItem struct {
	ID          int64        `json:"id"`
	Name        string       `json:"name"`
	Site        string       `json:"site"`
	HeightU     int64        `json:"height_u"`
	UsedU       int64        `json:"used_u"`
	PercentFull int          `json:"percent_full"`
	Devices     []rackDevice `json:"devices"`
}

func (s *Server) listRacks(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, site, height_u FROM Rack ORDER BY site, name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	racks := []rackItem{}
	for rows.Next() {
		var item rackItem
		if err := rows.Scan(&item.ID, &item.Name, &item.Site, &item.HeightU); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Devices = []rackDevice{}
		racks = append(racks, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	for i := range racks {
		var used int64
		if err := s.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM RackDevice WHERE rack_id = ? AND side = 'front'`, racks[i].ID).Scan(&used); err != nil {
			s.internal(w, err)
			return
		}
		racks[i].UsedU = used
		if racks[i].HeightU > 0 {
			racks[i].PercentFull = int(float64(used) / float64(racks[i].HeightU) * 100)
		}
		devices, err := rackDevices(r.Context(), s.db, racks[i].ID)
		if err != nil {
			s.internal(w, err)
			return
		}
		racks[i].Devices = devices
	}
	writeJSON(w, http.StatusOK, items(racks))
}

func rackDevices(ctx context.Context, q ipam.Querier, rackID int64) ([]rackDevice, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT rd.id, rd.position_u, rd.side, rd.device_id, rd.nonnet_device_name, d.name
		FROM RackDevice rd
		LEFT JOIN Device d ON rd.device_id = d.id
		WHERE rd.rack_id = ?
		ORDER BY rd.position_u, rd.side`, rackID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []rackDevice{}
	for rows.Next() {
		var item rackDevice
		var deviceID sql.NullInt64
		var nonnet, name sql.NullString
		if err := rows.Scan(&item.ID, &item.PositionU, &item.Side, &deviceID, &nonnet, &name); err != nil {
			return nil, err
		}
		item.DeviceID = intPtr(deviceID)
		item.NonnetDeviceName = strPtr(nonnet)
		item.DeviceName = strPtr(name)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Server) getRack(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name, site string
	var height int64
	err := s.db.QueryRowContext(r.Context(), `SELECT name, site, height_u FROM Rack WHERE id = ?`, id).Scan(&name, &site, &height)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Rack not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	devices, err := rackDevices(r.Context(), s.db, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	for i := range devices {
		if devices[i].DeviceID != nil {
			if devices[i].DeviceName == nil {
				unknown := "Unknown"
				devices[i].DeviceName = &unknown
			}
			continue
		}
		devices[i].DeviceName = devices[i].NonnetDeviceName
	}
	type siteDevice struct {
		ID          int64   `json:"id"`
		Name        string  `json:"name"`
		Description *string `json:"description"`
	}
	siteDevices := []siteDevice{}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT DISTINCT Device.id, Device.name, Device.description
		FROM Device
		JOIN DeviceIPAddress ON Device.id = DeviceIPAddress.device_id
		JOIN IPAddress ON DeviceIPAddress.ip_id = IPAddress.id
		JOIN Subnet ON IPAddress.subnet_id = Subnet.id
		WHERE Subnet.site = ?`, site)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var item siteDevice
		var description sql.NullString
		if err := rows.Scan(&item.ID, &item.Name, &description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Description = strPtr(description)
		siteDevices = append(siteDevices, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "site": site, "height_u": height,
		"devices": devices, "site_devices": siteDevices,
	})
}

func (s *Server) createRack(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["name"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name, site, and height_u are required"})
		return
	}
	if _, exists := body["site"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name, site, and height_u are required"})
		return
	}
	if _, exists := body["height_u"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name, site, and height_u are required"})
		return
	}
	height, okHeight := intVal(body["height_u"])
	if !okHeight {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "height_u must be an integer"})
		return
	}
	if height <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "height_u must be greater than zero"})
		return
	}
	name := strVal(body["name"])
	site := strVal(body["site"])
	user := userFrom(r.Context())
	var id int64
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		res, err := tx.ExecContext(r.Context(), `INSERT INTO Rack (name, site, height_u) VALUES (?, ?, ?)`, name, site, height)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "add_rack", "Added rack '"+name+"' at site '"+site+"' ("+itoa(int(height))+"U)", nil)
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "name": name, "site": site, "height_u": height})
}

func (s *Server) updateRack(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	user := userFrom(r.Context())
	var name, site string
	var height int64
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var oldName string
		err := tx.QueryRowContext(r.Context(), `SELECT name, site, height_u FROM Rack WHERE id = ?`, id).Scan(&oldName, &site, &height)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Rack not found")
		}
		if err != nil {
			return err
		}
		name = strings.TrimSpace(siteOr(body, "name", oldName))
		site = strings.TrimSpace(siteOr(body, "site", site))
		if value, exists := body["height_u"]; exists {
			parsed, ok := intVal(value)
			if !ok {
				return errString(http.StatusBadRequest, "height_u must be an integer")
			}
			height = parsed
		}
		if height <= 0 {
			return errString(http.StatusBadRequest, "height_u must be greater than zero")
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE Rack SET name = ?, site = ?, height_u = ? WHERE id = ?`, name, site, height, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "edit_rack", "Updated rack '"+oldName+"' to '"+name+"' at site '"+site+"' ("+itoa(int(height))+"U)", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "name": name, "site": site, "height_u": height})
}

func siteOr(body map[string]any, key, fallback string) string {
	value, exists := body[key]
	if !exists || !truthy(value) {
		return fallback
	}
	return strVal(value)
}

func (s *Server) deleteRack(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	var name string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		err := tx.QueryRowContext(r.Context(), `SELECT name FROM Rack WHERE id = ?`, id).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Rack not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM Rack WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "delete_rack", "Deleted rack '"+name+"'", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "Rack deleted successfully",
		"rack":    map[string]any{"id": id, "name": name},
	})
}

func (s *Server) addRackDevice(w http.ResponseWriter, r *http.Request) {
	rackID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["position_u"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "position_u and side are required"})
		return
	}
	if _, exists := body["side"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "position_u and side are required"})
		return
	}
	position, okPos := intVal(body["position_u"])
	if !okPos {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "position_u must be an integer"})
		return
	}
	side := strings.ToLower(strVal(body["side"]))
	if side != "front" && side != "back" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "side must be either 'front' or 'back'"})
		return
	}
	var deviceID *int64
	if raw, exists := body["device_id"]; exists && raw != nil {
		parsed, ok := intVal(raw)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "device_id must be an integer"})
			return
		}
		deviceID = &parsed
	}
	nonnet := ""
	if raw, exists := body["nonnet_device_name"]; exists && raw != nil {
		nonnet = strVal(raw)
	}
	if deviceID == nil && strings.TrimSpace(nonnet) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Either device_id or nonnet_device_name is required"})
		return
	}
	user := userFrom(r.Context())
	var response map[string]any
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var rackName string
		var height int64
		err := tx.QueryRowContext(r.Context(), `SELECT name, height_u FROM Rack WHERE id = ?`, rackID).Scan(&rackName, &height)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Rack not found")
		}
		if err != nil {
			return err
		}
		if position < 1 || position > height {
			return errString(http.StatusBadRequest, "Invalid U position: "+itoa(int(position))+". Rack is "+itoa(int(height))+"U tall.")
		}
		var occupied int64
		if err := tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM RackDevice WHERE rack_id = ? AND position_u = ? AND side = ?`, rackID, position, side).Scan(&occupied); err != nil {
			return err
		}
		if occupied > 0 {
			return errString(http.StatusBadRequest, "U"+itoa(int(position))+" on the "+side+" is already occupied.")
		}
		var deviceName string
		var action, details string
		var storedNonnet any
		if deviceID != nil {
			err := tx.QueryRowContext(r.Context(), `SELECT name FROM Device WHERE id = ?`, *deviceID).Scan(&deviceName)
			if errors.Is(err, sql.ErrNoRows) {
				return errString(http.StatusNotFound, "Device not found")
			}
			if err != nil {
				return err
			}
			action = "rack_add_device"
			details = "Assigned device '" + deviceName + "' to rack '" + rackName + "' U" + itoa(int(position)) + " (" + side + ")"
		} else {
			deviceName = strings.TrimSpace(nonnet)
			if deviceName == "" {
				return errString(http.StatusBadRequest, "nonnet_device_name is required when device_id is not provided")
			}
			storedNonnet = deviceName
			action = "rack_add_nonnet_device"
			details = "Added non-networked device '" + deviceName + "' to rack '" + rackName + "' U" + itoa(int(position)) + " (" + side + ")"
		}
		res, err := tx.ExecContext(r.Context(), `
			INSERT INTO RackDevice (rack_id, device_id, position_u, side, nonnet_device_name)
			VALUES (?, ?, ?, ?, ?)`, rackID, deviceID, position, side, storedNonnet)
		if err != nil {
			return err
		}
		rowID, err := res.LastInsertId()
		if err != nil {
			return err
		}
		if err := ipam.AddAudit(r.Context(), tx, &user.ID, action, details, nil); err != nil {
			return err
		}
		var nonnetOut any
		if deviceID == nil {
			nonnetOut = deviceName
		}
		response = map[string]any{
			"message": "Device added to rack successfully",
			"rack_device": map[string]any{
				"id": rowID, "rack_id": rackID, "device_id": deviceID,
				"nonnet_device_name": nonnetOut, "device_name": deviceName,
				"position_u": position, "side": side,
			},
		}
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, response)
}

func (s *Server) removeRackDevice(w http.ResponseWriter, r *http.Request) {
	rackID, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	rowID, ok := pathID(w, r, "rackDeviceId")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var deviceID sql.NullInt64
		var nonnet, deviceName, rackName, side sql.NullString
		var position int64
		err := tx.QueryRowContext(r.Context(), `
			SELECT rd.device_id, rd.nonnet_device_name, rd.position_u, rd.side, d.name, r.name
			FROM RackDevice rd
			JOIN Rack r ON rd.rack_id = r.id
			LEFT JOIN Device d ON rd.device_id = d.id
			WHERE rd.id = ? AND rd.rack_id = ?`, rowID, rackID).
			Scan(&deviceID, &nonnet, &position, &side, &deviceName, &rackName)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Device not found in rack")
		}
		if err != nil {
			return err
		}
		label := ""
		if deviceID.Valid {
			if deviceName.Valid && deviceName.String != "" {
				label = deviceName.String
			} else {
				label = itoa(int(deviceID.Int64))
			}
		} else if nonnet.Valid {
			label = nonnet.String
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM RackDevice WHERE id = ? AND rack_id = ?`, rowID, rackID); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "rack_remove_device",
			"Removed device '"+label+"' from rack '"+rackName.String+"' U"+itoa(int(position))+" ("+side.String+")", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "Device removed from rack successfully", "rack_device_id": rowID})
}

func (s *Server) exportRack(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name, site string
	err := s.db.QueryRowContext(r.Context(), `SELECT name, site FROM Rack WHERE id = ?`, id).Scan(&name, &site)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Rack not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	devices, err := rackDevices(r.Context(), s.db, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	sort.SliceStable(devices, func(i, j int) bool {
		if devices[i].PositionU != devices[j].PositionU {
			return devices[i].PositionU > devices[j].PositionU
		}
		return devices[i].Side < devices[j].Side
	})
	rows := [][]string{{"Rack: " + name + " (" + site + ")"}, {"U", "Side", "Device"}}
	for _, device := range devices {
		label := ""
		if device.DeviceName != nil && *device.DeviceName != "" {
			label = *device.DeviceName
		} else if device.NonnetDeviceName != nil {
			label = *device.NonnetDeviceName
		}
		rows = append(rows, []string{itoa(int(device.PositionU)), device.Side, label})
	}
	writeCSV(w, strings.ReplaceAll(name, " ", "_")+"_rack.csv", rows)
}
