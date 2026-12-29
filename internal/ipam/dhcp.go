package ipam

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
)

type IPRef struct {
	ID int64
	IP string
}

func ExcludedIPs(raw string) []string {
	raw = strings.ReplaceAll(raw, " ", "")
	if raw == "" {
		return nil
	}
	out := make([]string, 0)
	for _, part := range strings.Split(raw, ",") {
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

func containsIP(list []string, ip string) bool {
	for _, item := range list {
		if item == ip {
			return true
		}
	}
	return false
}

func FilterOutsideDHCP(ips []IPRef, start, end, excluded string) []IPRef {
	excludedList := ExcludedIPs(excluded)
	inRange := false
	filtered := make([]IPRef, 0, len(ips))
	for _, item := range ips {
		if item.IP == start {
			inRange = true
		}
		if containsIP(excludedList, item.IP) || !inRange {
			filtered = append(filtered, item)
		}
		if item.IP == end {
			inRange = false
		}
	}
	return filtered
}

func dhcpReserved(all []string, ip, start, end, excluded string) bool {
	excludedList := ExcludedIPs(excluded)
	if containsIP(excludedList, ip) {
		return false
	}
	inRange := false
	for _, poolIP := range all {
		if poolIP == start {
			inRange = true
		}
		if inRange && !containsIP(excludedList, poolIP) && poolIP == ip {
			return true
		}
		if poolIP == end {
			inRange = false
		}
	}
	return false
}

func DHCPPool(ctx context.Context, q Querier, subnetID int64) (start, end, excluded string, ok bool, err error) {
	var excludedValue sql.NullString
	err = q.QueryRowContext(ctx, `SELECT start_ip, end_ip, excluded_ips FROM DHCPPool WHERE subnet_id = ?`, subnetID).
		Scan(&start, &end, &excludedValue)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", "", false, nil
	}
	if err != nil {
		return "", "", "", false, err
	}
	if excludedValue.Valid {
		excluded = excludedValue.String
	}
	return start, end, excluded, true, nil
}

func IsDHCPReserved(ctx context.Context, q Querier, subnetID int64, ip string) (bool, error) {
	start, end, excluded, ok, err := DHCPPool(ctx, q, subnetID)
	if err != nil || !ok {
		return false, err
	}
	rows, err := q.QueryContext(ctx, `SELECT ip FROM IPAddress WHERE subnet_id = ? ORDER BY INET_ATON(ip)`, subnetID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	var all []string
	for rows.Next() {
		var addr string
		if err := rows.Scan(&addr); err != nil {
			return false, err
		}
		all = append(all, addr)
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	return dhcpReserved(all, ip, start, end, excluded), nil
}

func ConfigureDHCP(ctx context.Context, q Querier, subnetID int64, start, end, excluded, subnetName, subnetCIDR string, userID int64, isUpdate bool) (map[string]string, error) {
	excluded = strings.ReplaceAll(excluded, " ", "")
	excludedList := ExcludedIPs(excluded)
	rows, err := q.QueryContext(ctx, `SELECT ip FROM IPAddress WHERE subnet_id = ? ORDER BY INET_ATON(ip)`, subnetID)
	if err != nil {
		return nil, err
	}
	var all []string
	for rows.Next() {
		var addr string
		if err := rows.Scan(&addr); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, addr)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	if !containsIP(all, start) || !containsIP(all, end) {
		return nil, E(400, "Start and End IP must be within the subnet.")
	}
	// all is in address order, so a later start means a reversed range.
	if slices.Index(all, start) > slices.Index(all, end) {
		return nil, E(400, "Start IP must not be after End IP.")
	}
	if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET hostname=NULL WHERE subnet_id=? AND hostname='DHCP'`, subnetID); err != nil {
		return nil, err
	}
	action := "dhcp_pool_create"
	details := "Created DHCP pool for subnet " + subnetName + " (" + subnetCIDR + "): " + start + " - " + end + ", excluded: " + excluded
	if isUpdate {
		if _, err := q.ExecContext(ctx, `UPDATE DHCPPool SET start_ip = ?, end_ip = ?, excluded_ips = ? WHERE subnet_id = ?`, start, end, excluded, subnetID); err != nil {
			return nil, err
		}
		action = "dhcp_pool_update"
		details = "Updated DHCP pool for subnet " + subnetName + " (" + subnetCIDR + "): " + start + " - " + end + ", excluded: " + excluded
	} else {
		if _, err := q.ExecContext(ctx, `INSERT INTO DHCPPool (subnet_id, start_ip, end_ip, excluded_ips) VALUES (?, ?, ?, ?)`, subnetID, start, end, excluded); err != nil {
			return nil, err
		}
	}
	inRange := false
	for _, ip := range all {
		if ip == start {
			inRange = true
		}
		if inRange && !containsIP(excludedList, ip) {
			if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET hostname='DHCP' WHERE subnet_id=? AND ip=?`, subnetID, ip); err != nil {
				return nil, err
			}
		}
		if ip == end {
			break
		}
	}
	if err := AddAudit(ctx, q, &userID, action, details, &subnetID); err != nil {
		return nil, err
	}
	return map[string]string{"start_ip": start, "end_ip": end, "excluded_ips": excluded}, nil
}

func RemoveDHCP(ctx context.Context, q Querier, subnetID int64, subnetName, subnetCIDR string, userID int64) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM DHCPPool WHERE subnet_id = ?`, subnetID); err != nil {
		return err
	}
	if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET hostname=NULL WHERE subnet_id=? AND hostname='DHCP'`, subnetID); err != nil {
		return err
	}
	return AddAudit(ctx, q, &userID, "dhcp_pool_remove", "Removed DHCP pool for subnet "+subnetName+" ("+subnetCIDR+")", &subnetID)
}
