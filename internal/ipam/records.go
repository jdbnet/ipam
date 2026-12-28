package ipam

import (
	"context"
	"database/sql"
	"errors"
)

func deviceName(ctx context.Context, q Querier, deviceID int64) (string, error) {
	var name string
	err := q.QueryRowContext(ctx, `SELECT name FROM Device WHERE id = ?`, deviceID).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return name, err
}

func subnetNameCIDR(ctx context.Context, q Querier, subnetID int64) (string, string, error) {
	var name, cidr string
	err := q.QueryRowContext(ctx, `SELECT name, cidr FROM Subnet WHERE id = ?`, subnetID).Scan(&name, &cidr)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	return name, cidr, err
}

func AssignIP(ctx context.Context, q Querier, deviceID, ipID, userID int64) (string, error) {
	var ip string
	var subnetID int64
	err := q.QueryRowContext(ctx, `SELECT ip, subnet_id FROM IPAddress WHERE id = ?`, ipID).Scan(&ip, &subnetID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", E(404, "IP not found")
	}
	if err != nil {
		return "", err
	}
	var site sql.NullString
	err = q.QueryRowContext(ctx, `SELECT site FROM Subnet WHERE id = ?`, subnetID).Scan(&site)
	if errors.Is(err, sql.ErrNoRows) {
		return "", E(404, "Subnet not found")
	}
	if err != nil {
		return "", err
	}
	newSite := "Unassigned"
	if site.Valid && site.String != "" {
		newSite = site.String
	}
	rows, err := q.QueryContext(ctx, `
		SELECT DISTINCT s.site
		FROM DeviceIPAddress dia
		JOIN IPAddress ip ON dia.ip_id = ip.id
		JOIN Subnet s ON ip.subnet_id = s.id
		WHERE dia.device_id = ?`, deviceID)
	if err != nil {
		return "", err
	}
	existing := map[string]struct{}{}
	for rows.Next() {
		var existingSite sql.NullString
		if err := rows.Scan(&existingSite); err != nil {
			rows.Close()
			return "", err
		}
		name := "Unassigned"
		if existingSite.Valid && existingSite.String != "" {
			name = existingSite.String
		}
		existing[name] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return "", err
	}
	rows.Close()
	if len(existing) > 0 {
		if _, ok := existing[newSite]; !ok {
			if len(existing) == 1 {
				home := ""
				for name := range existing {
					home = name
				}
				return "", Errorf(400, "Device is homed at site \"%s\"; cannot assign an IP from site \"%s\"", home, newSite)
			}
			return "", Errorf(400, "Device already has IPs at other sites; cannot assign an IP from site \"%s\"", newSite)
		}
	}
	var assignedID int64
	err = q.QueryRowContext(ctx, `SELECT id FROM DeviceIPAddress WHERE ip_id = ?`, ipID).Scan(&assignedID)
	if err == nil {
		return "", E(400, "IP already assigned")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	reserved, err := IsDHCPReserved(ctx, q, subnetID, ip)
	if err != nil {
		return "", err
	}
	if reserved {
		return "", E(400, "IP is reserved for DHCP")
	}
	name, err := deviceName(ctx, q, deviceID)
	if err != nil {
		return "", err
	}
	if name == "" {
		return "", E(404, "Device not found")
	}
	subnetName, subnetCIDR, err := subnetNameCIDR(ctx, q, subnetID)
	if err != nil {
		return "", err
	}
	if _, err := q.ExecContext(ctx, `INSERT INTO DeviceIPAddress (device_id, ip_id) VALUES (?, ?)`, deviceID, ipID); err != nil {
		return "", err
	}
	if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET hostname = ? WHERE id = ?`, name, ipID); err != nil {
		return "", err
	}
	details := "Assigned IP " + ip + " (" + subnetName + " " + subnetCIDR + ") to device " + name
	if err := AddAudit(ctx, q, &userID, "device_add_ip", details, &subnetID); err != nil {
		return "", err
	}
	return ip, nil
}

func DeleteDevice(ctx context.Context, q Querier, deviceID, userID int64) (string, error) {
	name, err := deviceName(ctx, q, deviceID)
	if err != nil {
		return "", err
	}
	if name == "" {
		return "", nil
	}
	if err := AddAudit(ctx, q, &userID, "delete_device", "Deleted device "+name, nil); err != nil {
		return "", err
	}
	rows, err := q.QueryContext(ctx, `SELECT ip_id FROM DeviceIPAddress WHERE device_id = ?`, deviceID)
	if err != nil {
		return "", err
	}
	var ipIDs []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return "", err
		}
		ipIDs = append(ipIDs, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return "", err
	}
	rows.Close()
	for _, id := range ipIDs {
		if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET hostname = NULL WHERE id = ?`, id); err != nil {
			return "", err
		}
	}
	if _, err := q.ExecContext(ctx, `DELETE FROM DeviceIPAddress WHERE device_id = ?`, deviceID); err != nil {
		return "", err
	}
	if _, err := q.ExecContext(ctx, `DELETE FROM Device WHERE id = ?`, deviceID); err != nil {
		return "", err
	}
	return name, nil
}

func CreateSubnet(ctx context.Context, q Querier, name, cidr, site string, vlanID *int64, vlanDescription, vlanNotes string, userID int64) (int64, error) {
	hosts, err := IPv4Hosts(cidr)
	if err != nil {
		return 0, err
	}
	var siteValue any
	if site != "" {
		siteValue = site
	}
	var nextOrder int64
	if err := q.QueryRowContext(ctx, `SELECT COALESCE(MAX(sort_order), -1) + 1 FROM Subnet WHERE site = ? OR (site IS NULL AND ? IS NULL)`, siteValue, siteValue).Scan(&nextOrder); err != nil {
		return 0, err
	}
	var description any
	if vlanDescription != "" {
		description = vlanDescription
	}
	var notes any
	if vlanNotes != "" {
		notes = vlanNotes
	}
	res, err := q.ExecContext(ctx, `
		INSERT INTO Subnet (name, cidr, site, vlan_id, vlan_description, vlan_notes, sort_order)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, name, cidr, siteValue, vlanID, description, notes, nextOrder)
	if err != nil {
		return 0, err
	}
	subnetID, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := InsertHosts(ctx, q, subnetID, hosts); err != nil {
		return 0, err
	}
	if err := AddAudit(ctx, q, &userID, "add_subnet", "Added subnet "+name+" ("+cidr+")", &subnetID); err != nil {
		return 0, err
	}
	return subnetID, nil
}
