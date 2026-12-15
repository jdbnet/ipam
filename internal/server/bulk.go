package server

import (
	"database/sql"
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

func (s *Server) bulkCreateDevices(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	user := userFrom(r.Context())
	success := []map[string]any{}
	failed := []map[string]any{}
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		for _, raw := range stringList(body["names"]) {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			res, execErr := tx.ExecContext(r.Context(), `INSERT INTO Device (name) VALUES (?)`, name)
			if execErr != nil {
				failed = append(failed, map[string]any{"name": name, "reason": execErr.Error()})
				continue
			}
			id, idErr := res.LastInsertId()
			if idErr != nil {
				failed = append(failed, map[string]any{"name": name, "reason": idErr.Error()})
				continue
			}
			if auditErr := ipam.AddAudit(r.Context(), tx, &user.ID, "add_device", "Added device "+name, nil); auditErr != nil {
				failed = append(failed, map[string]any{"name": name, "reason": auditErr.Error()})
				continue
			}
			success = append(success, map[string]any{"id": id, "name": name})
		}
		return nil
	})
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"success": success, "failed": failed})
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
