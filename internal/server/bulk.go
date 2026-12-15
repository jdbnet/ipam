package server

import (
	"context"
	"database/sql"
	"errors"
	"net"
	"net/http"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) bulkAssignIPs(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	deviceID, _ := intVal(body["device_id"])
	user := userFrom(r.Context())
	success := []map[string]any{}
	failed := []map[string]any{}
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		for _, ipID := range intList(body["ip_ids"]) {
			ip, assignErr := ipam.AssignIP(r.Context(), tx, deviceID, ipID, user.ID)
			if assignErr != nil {
				failed = append(failed, map[string]any{"ip_id": ipID, "reason": assignErr.Error()})
				continue
			}
			success = append(success, map[string]any{"ip_id": ipID, "ip": ip})
		}
		return nil
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"success": success, "failed": failed})
}

func (s *Server) ipAvailability(w http.ResponseWriter, r *http.Request) {
	ip := strings.TrimSpace(r.URL.Query().Get("ip"))
	if ip == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "ip is required"})
		return
	}
	_, reason, err := lookupFreeIP(r.Context(), s.db, ip)
	if err != nil {
		s.internal(w, err)
		return
	}
	body := map[string]any{"free": reason == ""}
	if reason != "" {
		body["reason"] = reason
	}
	writeJSON(w, http.StatusOK, body)
}

type bulkDevice struct {
	name string
	ip   string
}

func (s *Server) bulkCreateDevices(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	devices, err := bulkDevices(body)
	if err != nil {
		s.writePlain(w, err)
		return
	}
	user := userFrom(r.Context())
	for _, device := range devices {
		if device.ip != "" && !user.Allows("add_device_ip") {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "Permission denied", "permission": "add_device_ip"})
			return
		}
	}
	success := []map[string]any{}
	err = s.withTx(r.Context(), func(tx *sql.Tx) error {
		seen := map[string]struct{}{}
		for _, device := range devices {
			var ipID int64
			if device.ip != "" {
				if _, taken := seen[device.ip]; taken {
					return errString(http.StatusBadRequest, device.ip+" is listed more than once")
				}
				seen[device.ip] = struct{}{}
				id, reason, lookupErr := lookupFreeIP(r.Context(), tx, device.ip)
				if lookupErr != nil {
					return lookupErr
				}
				if reason != "" {
					return errString(http.StatusBadRequest, device.ip+" "+reason)
				}
				ipID = id
			}
			res, execErr := tx.ExecContext(r.Context(), `INSERT INTO Device (name) VALUES (?)`, device.name)
			if execErr != nil {
				return execErr
			}
			id, idErr := res.LastInsertId()
			if idErr != nil {
				return idErr
			}
			if auditErr := ipam.AddAudit(r.Context(), tx, &user.ID, "add_device", "Added device "+device.name, nil); auditErr != nil {
				return auditErr
			}
			if ipID != 0 {
				if _, assignErr := ipam.AssignIP(r.Context(), tx, id, ipID, user.ID); assignErr != nil {
					return assignErr
				}
			}
			item := map[string]any{"id": id, "name": device.name}
			if device.ip != "" {
				item["ip"] = device.ip
			}
			success = append(success, item)
		}
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"success": success, "failed": []any{}})
}

func bulkDevices(body map[string]any) ([]bulkDevice, error) {
	out := []bulkDevice{}
	if raw, ok := body["devices"]; ok {
		items, ok := objectList(raw)
		if !ok {
			return nil, errString(http.StatusBadRequest, "devices must be a list")
		}
		for _, item := range items {
			name := strings.TrimSpace(strVal(item["name"]))
			ip := strings.TrimSpace(strVal(item["ip"]))
			if name == "" && ip == "" {
				continue
			}
			if name == "" {
				return nil, errString(http.StatusBadRequest, "Each address needs a device name")
			}
			out = append(out, bulkDevice{name: name, ip: ip})
		}
	} else {
		for _, raw := range stringList(body["names"]) {
			name := strings.TrimSpace(raw)
			if name != "" {
				out = append(out, bulkDevice{name: name})
			}
		}
	}
	if len(out) == 0 {
		return nil, errString(http.StatusBadRequest, "Enter at least one device name")
	}
	return out, nil
}

// lookupFreeIP returns the address id when it can be assigned. reason is set when it cannot.
func lookupFreeIP(ctx context.Context, q ipam.Querier, raw string) (int64, string, error) {
	ip := strings.TrimSpace(raw)
	if net.ParseIP(ip) == nil {
		return 0, "is not a valid address", nil
	}
	var id, subnetID int64
	err := q.QueryRowContext(ctx, `SELECT id, subnet_id FROM IPAddress WHERE ip = ?`, ip).Scan(&id, &subnetID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "is not in a subnet", nil
	}
	if err != nil {
		return 0, "", err
	}
	var assigned int
	err = q.QueryRowContext(ctx, `SELECT 1 FROM DeviceIPAddress WHERE ip_id = ?`, id).Scan(&assigned)
	if err == nil {
		return 0, "is already assigned", nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, "", err
	}
	reserved, err := ipam.IsDHCPReserved(ctx, q, subnetID, ip)
	if err != nil {
		return 0, "", err
	}
	if reserved {
		return 0, "is reserved for DHCP", nil
	}
	return id, "", nil
}

func (s *Server) bulkAssignTags(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	tagID, _ := intVal(body["tag_id"])
	user := userFrom(r.Context())
	success := []map[string]any{}
	failed := []map[string]any{}
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		for _, deviceID := range intList(body["device_ids"]) {
			if assignErr := ipam.AssignTag(r.Context(), tx, deviceID, tagID, user.ID); assignErr != nil {
				failed = append(failed, map[string]any{"device_id": deviceID, "reason": assignErr.Error()})
				continue
			}
			success = append(success, map[string]any{"device_id": deviceID})
		}
		return nil
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"success": success, "failed": failed})
}

func (s *Server) bulkExportSubnets(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	rows := [][]string{}
	for _, subnetID := range intList(body["subnet_ids"]) {
		var name, cidr string
		err := s.db.QueryRowContext(r.Context(), `SELECT name, cidr FROM Subnet WHERE id = ?`, subnetID).Scan(&name, &cidr)
		if err != nil {
			continue
		}
		data, err := subnetCSVRows(r, s.db, subnetID)
		if err != nil {
			s.internal(w, err)
			return
		}
		rows = append(rows, []string{"Subnet: " + name + " (" + cidr + ")"})
		rows = append(rows, []string{"IP Address", "Hostname", "Description"})
		rows = append(rows, data...)
		rows = append(rows, []string{})
	}
	writeCSV(w, "bulk_subnet_export.csv", rows)
}
