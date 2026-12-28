package server

import (
	"database/sql"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/jdbnet/ipam/internal/ipam"
)

func (s *Server) dashboard(w http.ResponseWriter, r *http.Request) {
	utils, err := loadUtilization(r.Context(), s.db)
	if err != nil {
		s.internal(w, err)
		return
	}
	var deviceCount, subnetCount int64
	if err := s.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM Device`).Scan(&deviceCount); err != nil {
		s.internal(w, err)
		return
	}
	if err := s.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM Subnet`).Scan(&subnetCount); err != nil {
		s.internal(w, err)
		return
	}
	var totalIPs, usedIPs int64
	alerting := 0
	for _, item := range utils {
		totalIPs += item.Total
		usedIPs += item.Used
		if item.Percent >= 90 {
			alerting++
		}
	}
	available := totalIPs - usedIPs
	if available < 0 {
		available = 0
	}
	percent := 0.0
	if totalIPs > 0 {
		percent = round1(float64(usedIPs) / float64(totalIPs) * 100)
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, cidr, site, vlan_id FROM Subnet ORDER BY name`)
	if err != nil {
		s.internal(w, err)
		return
	}
	overview := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, cidr string
		var site sql.NullString
		var vlan sql.NullInt64
		if err := rows.Scan(&id, &name, &cidr, &site, &vlan); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		u := utils[id]
		status := "active"
		if u.Percent >= 90 {
			status = "alerting"
		}
		siteName := "Unassigned"
		if site.Valid && site.String != "" {
			siteName = site.String
		}
		overview = append(overview, map[string]any{
			"id": id, "name": name, "cidr": cidr, "site": siteName, "vlan_id": intPtr(vlan),
			"utilization": u.Percent, "available": u.Total - u.Used, "status": status,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	actRows, err := s.db.QueryContext(r.Context(), `SELECT timestamp FROM AuditLog WHERE timestamp >= ?`,
		ipam.FormatTimestamp(time.Now().Add(-24*time.Hour)))
	if err != nil {
		s.internal(w, err)
		return
	}
	defer actRows.Close()
	activity := []string{}
	for actRows.Next() {
		var stamp sql.NullTime
		if err := actRows.Scan(&stamp); err != nil {
			s.internal(w, err)
			return
		}
		if stamp.Valid {
			activity = append(activity, timeString(stamp.Time))
		}
	}
	if err := actRows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"stats": map[string]any{
			"total_ips": totalIPs, "used_ips": usedIPs, "available_ips": available,
			"utilization_percent": percent, "subnet_count": subnetCount,
			"alerting_subnets": alerting, "device_count": deviceCount,
		},
		"subnet_overview": overview,
		"activity":        activity,
	})
}

func (s *Server) search(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	results := map[string]any{
		"subnets": []any{}, "ips": []any{}, "devices": []any{}, "tags": []any{}, "racks": []any{}, "sites": []string{},
	}
	if query == "" {
		writeJSON(w, http.StatusOK, results)
		return
	}
	pattern := "%" + query + "%"
	subnets := []map[string]any{}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT id, name, cidr, site FROM Subnet
		WHERE name LIKE ? OR cidr LIKE ? OR site LIKE ? ORDER BY site, name`, pattern, pattern, pattern)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var id int64
		var name, cidr string
		var site sql.NullString
		if err := rows.Scan(&id, &name, &cidr, &site); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		siteName := "Unassigned"
		if site.Valid && site.String != "" {
			siteName = site.String
		}
		subnets = append(subnets, map[string]any{"id": id, "name": name, "cidr": cidr, "site": siteName})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	ips := []map[string]any{}
	rows, err = s.db.QueryContext(r.Context(), `
		SELECT ip.id, ip.ip, ip.hostname, ip.subnet_id, s.name, s.cidr, s.site
		FROM IPAddress ip JOIN Subnet s ON ip.subnet_id = s.id
		WHERE ip.ip LIKE ? OR ip.hostname LIKE ? OR ip.notes LIKE ?
		ORDER BY INET_ATON(ip.ip)`, pattern, pattern, pattern)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var id, subnetID int64
		var ip, subnetName, cidr string
		var hostname, site sql.NullString
		if err := rows.Scan(&id, &ip, &hostname, &subnetID, &subnetName, &cidr, &site); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		siteName := "Unassigned"
		if site.Valid && site.String != "" {
			siteName = site.String
		}
		ips = append(ips, map[string]any{
			"id": id, "ip": ip, "hostname": strPtr(hostname), "subnet_id": subnetID,
			"subnet_name": subnetName, "cidr": cidr, "site": siteName,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	devices := []map[string]any{}
	rows, err = s.db.QueryContext(r.Context(), `SELECT id, name, description FROM Device WHERE name LIKE ? OR description LIKE ? ORDER BY name`, pattern, pattern)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var id int64
		var name string
		var description sql.NullString
		if err := rows.Scan(&id, &name, &description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		devices = append(devices, map[string]any{"id": id, "name": name, "description": strPtr(description)})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	tags := []map[string]any{}
	rows, err = s.db.QueryContext(r.Context(), `SELECT id, name, description FROM Tag WHERE name LIKE ? OR description LIKE ? ORDER BY name`, pattern, pattern)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var id int64
		var name string
		var description sql.NullString
		if err := rows.Scan(&id, &name, &description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		tags = append(tags, map[string]any{"id": id, "name": name, "description": strPtr(description)})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	racks := []map[string]any{}
	rows, err = s.db.QueryContext(r.Context(), `SELECT id, name, site, height_u FROM Rack WHERE name LIKE ? OR site LIKE ? ORDER BY site, name`, pattern, pattern)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var id, height int64
		var name, site string
		if err := rows.Scan(&id, &name, &site, &height); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		racks = append(racks, map[string]any{"id": id, "name": name, "site": site, "height_u": height})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	seen := map[string]struct{}{}
	for _, item := range subnets {
		if site, ok := item["site"].(string); ok {
			seen[site] = struct{}{}
		}
	}
	for _, item := range ips {
		if site, ok := item["site"].(string); ok {
			seen[site] = struct{}{}
		}
	}
	for _, item := range racks {
		if site, ok := item["site"].(string); ok && site != "" {
			seen[site] = struct{}{}
		}
	}
	needle := strings.ToLower(query)
	sites := []string{}
	for site := range seen {
		if strings.Contains(strings.ToLower(site), needle) {
			sites = append(sites, site)
		}
	}
	sort.Strings(sites)
	results["subnets"] = subnets
	results["ips"] = ips
	results["devices"] = devices
	results["tags"] = tags
	results["racks"] = racks
	results["sites"] = sites
	writeJSON(w, http.StatusOK, results)
}
