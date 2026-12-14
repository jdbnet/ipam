package ipam

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
)

var (
	historyIPPattern     = regexp.MustCompile(`IP\s+([\d\.]+)`)
	historyDevicePattern = regexp.MustCompile(`(?:to|from)\s+device\s+([^\s]+)`)
)

type HistoryEntry struct {
	IP         string  `json:"ip"`
	Action     string  `json:"action"`
	DeviceName string  `json:"device_name"`
	SubnetName string  `json:"subnet_name"`
	SubnetCIDR string  `json:"subnet_cidr"`
	UserName   string  `json:"user_name"`
	Timestamp  *string `json:"timestamp"`
}

func IPHistory(ctx context.Context, q Querier, deviceID *int64, ipAddress string) ([]HistoryEntry, error) {
	deviceName := ""
	if deviceID != nil {
		err := q.QueryRowContext(ctx, `SELECT name FROM Device WHERE id = ?`, *deviceID).Scan(&deviceName)
		if errors.Is(err, sql.ErrNoRows) {
			return []HistoryEntry{}, nil
		}
		if err != nil {
			return nil, err
		}
	}
	query := `
		SELECT al.action, al.details, al.timestamp,
		       COALESCE(u.name, 'Deleted User') AS user_name,
		       s.name AS subnet_name, s.cidr AS subnet_cidr
		FROM AuditLog al
		LEFT JOIN User u ON al.user_id = u.id
		LEFT JOIN Subnet s ON al.subnet_id = s.id
		WHERE (al.action = 'device_add_ip' OR al.action = 'device_delete_ip')`
	args := []any{}
	if ipAddress != "" {
		query += ` AND al.details LIKE ?`
		args = append(args, "%IP "+ipAddress+"%")
	}
	if deviceID != nil && deviceName != "" {
		query += ` AND al.details LIKE ?`
		args = append(args, "%device "+deviceName+"%")
	}
	query += ` ORDER BY al.timestamp DESC`
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	history := make([]HistoryEntry, 0)
	for rows.Next() {
		var action string
		var details sql.NullString
		var ts sql.NullTime
		var userName string
		var subnetName, subnetCIDR sql.NullString
		if err := rows.Scan(&action, &details, &ts, &userName, &subnetName, &subnetCIDR); err != nil {
			return nil, err
		}
		text := ""
		if details.Valid {
			text = details.String
		}
		ipMatch := historyIPPattern.FindStringSubmatch(text)
		if ipMatch == nil {
			continue
		}
		extracted := ipMatch[1]
		if ipAddress != "" && extracted != ipAddress {
			continue
		}
		deviceMatch := historyDevicePattern.FindStringSubmatch(text)
		extractedDevice := "Unknown"
		if deviceMatch != nil {
			extractedDevice = deviceMatch[1]
		}
		if deviceID != nil && deviceName != "" && extractedDevice != deviceName {
			continue
		}
		entry := HistoryEntry{
			IP:         extracted,
			Action:     "removed",
			DeviceName: extractedDevice,
			SubnetName: "Unknown",
			SubnetCIDR: "",
			UserName:   userName,
			Timestamp:  NullTimeString(ts),
		}
		if action == "device_add_ip" {
			entry.Action = "assigned"
		}
		if subnetName.Valid && subnetName.String != "" {
			entry.SubnetName = subnetName.String
		}
		if subnetCIDR.Valid {
			entry.SubnetCIDR = subnetCIDR.String
		}
		history = append(history, entry)
	}
	return history, rows.Err()
}
