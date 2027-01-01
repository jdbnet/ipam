package ipam

import (
	"context"
	"database/sql"
	"encoding/binary"
	"fmt"
	"math/bits"
	"net"
	"slices"
	"strings"
)

// Renumbering is what Renumber changed.
type Renumbering struct {
	// Moved lists the addresses in use that changed, as "old -> new".
	Moved          []string
	Changed        int
	Added, Removed int
}

// None reports whether the addresses already matched the CIDR.
func (r Renumbering) None() bool { return r.Changed == 0 && r.Added == 0 && r.Removed == 0 }

type subnetAddress struct {
	id     int64
	ip     string
	value  uint32
	inUse  bool
	target string
}

// Renumber makes a subnet's addresses and DHCP pool match cidr. Rows keep their
// ids, so device assignments, hostnames and notes go with them.
//
// Where the old and new ranges overlap, addresses keep their value. Otherwise
// each one keeps its offset from the start of the range. An address in use that
// has no place in the new range is an error, so q must be a transaction.
//
// The old range is read from the rows, not from the Subnet table, so that rows
// left behind by a CIDR edit that did not renumber them are repaired too.
func Renumber(ctx context.Context, q Querier, subnetID int64, cidr string) (Renumbering, error) {
	var out Renumbering
	hosts, err := IPv4Hosts(cidr)
	if err != nil {
		return out, err
	}
	_, network, err := net.ParseCIDR(cidr)
	if err != nil {
		return out, ErrInvalidCIDR
	}
	rows, err := subnetAddresses(ctx, q, subnetID)
	if err != nil {
		return out, err
	}

	wanted := make(map[string]bool, len(hosts))
	for _, host := range hosts {
		wanted[host] = true
	}
	oldBase, overlap := addressBlock(rows, network)
	newBase := binary.BigEndian.Uint32(network.IP.To4())
	// relocate returns where an old address goes, and false if it has no place.
	relocate := func(value uint32) (string, bool) {
		if !overlap {
			value = newBase + (value - oldBase)
		}
		ip := uint32String(value)
		return ip, wanted[ip]
	}

	kept := make(map[string]bool, len(rows))
	var lost []string
	for i := range rows {
		target, ok := relocate(rows[i].value)
		if ok && !kept[target] {
			rows[i].target = target
			kept[target] = true
		} else if rows[i].inUse {
			lost = append(lost, rows[i].ip)
		}
	}
	if len(lost) > 0 {
		shown := strings.Join(lost[:min(len(lost), 5)], ", ")
		if len(lost) > 5 {
			shown += fmt.Sprintf(" and %d more", len(lost)-5)
		}
		return out, Errorf(400, "Cannot use %s: these addresses are in use and do not fit in it: %s. Unassign them and clear their notes, or choose a larger range.", cidr, shown)
	}
	if err := renumberDHCP(ctx, q, subnetID, cidr, relocate); err != nil {
		return out, err
	}

	for _, row := range rows {
		switch {
		case row.target == "":
			if _, err := q.ExecContext(ctx, `DELETE FROM IPAddress WHERE id = ?`, row.id); err != nil {
				return out, err
			}
			out.Removed++
		case row.target != row.ip:
			if _, err := q.ExecContext(ctx, `UPDATE IPAddress SET ip = ? WHERE id = ?`, row.target, row.id); err != nil {
				return out, err
			}
			out.Changed++
			if row.inUse {
				out.Moved = append(out.Moved, row.ip+" -> "+row.target)
			}
		}
	}
	added := slices.DeleteFunc(slices.Clone(hosts), func(host string) bool { return kept[host] })
	if err := InsertHosts(ctx, q, subnetID, added); err != nil {
		return out, err
	}
	out.Added = len(added)
	return out, nil
}

// subnetAddresses returns a subnet's rows in address order. A row is in use when
// a device holds it, or it carries notes or a hostname other than the DHCP marker.
func subnetAddresses(ctx context.Context, q Querier, subnetID int64) ([]subnetAddress, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT ip.id, ip.ip, ip.hostname, ip.notes,
		       EXISTS (SELECT 1 FROM DeviceIPAddress dia WHERE dia.ip_id = ip.id)
		FROM IPAddress ip
		WHERE ip.subnet_id = ?
		ORDER BY INET_ATON(ip.ip)`, subnetID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []subnetAddress
	for rows.Next() {
		var row subnetAddress
		var hostname, notes sql.NullString
		var assigned bool
		if err := rows.Scan(&row.id, &row.ip, &hostname, &notes, &assigned); err != nil {
			return nil, err
		}
		ip := net.ParseIP(row.ip).To4()
		if ip == nil {
			return nil, Errorf(400, "Subnet holds an address that is not IPv4: %s", row.ip)
		}
		row.value = binary.BigEndian.Uint32(ip)
		row.inUse = assigned || notes.String != "" || (hostname.String != "" && hostname.String != "DHCP")
		out = append(out, row)
	}
	return out, rows.Err()
}

// addressBlock finds the smallest block holding every row, which for a full set
// of hosts is the range they were made from. It returns the start of that block
// and whether it overlaps network.
func addressBlock(rows []subnetAddress, network *net.IPNet) (uint32, bool) {
	if len(rows) == 0 {
		return 0, true
	}
	first, last := rows[0].value, rows[len(rows)-1].value
	hostBits := bits.Len32(first ^ last)
	base := first &^ uint32(1<<hostBits-1)
	ones, _ := network.Mask.Size()
	shift := max(hostBits, 32-ones)
	return base, base>>shift == binary.BigEndian.Uint32(network.IP.To4())>>shift
}

func renumberDHCP(ctx context.Context, q Querier, subnetID int64, cidr string, relocate func(uint32) (string, bool)) error {
	start, end, excluded, ok, err := DHCPPool(ctx, q, subnetID)
	if err != nil || !ok {
		return err
	}
	move := func(address string) (string, bool) {
		ip := net.ParseIP(address).To4()
		if ip == nil {
			return "", false
		}
		return relocate(binary.BigEndian.Uint32(ip))
	}
	newStart, startOK := move(start)
	newEnd, endOK := move(end)
	if !startOK || !endOK {
		return Errorf(400, "Cannot use %s: the DHCP pool %s - %s does not fit in it. Change or remove the pool first.", cidr, start, end)
	}
	// An excluded address outside the new range is outside the pool too.
	var newExcluded []string
	for _, address := range ExcludedIPs(excluded) {
		if moved, ok := move(address); ok {
			newExcluded = append(newExcluded, moved)
		}
	}
	_, err = q.ExecContext(ctx, `UPDATE DHCPPool SET start_ip = ?, end_ip = ?, excluded_ips = ? WHERE subnet_id = ?`,
		newStart, newEnd, strings.Join(newExcluded, ","), subnetID)
	return err
}

func uint32String(value uint32) string {
	ip := make(net.IP, 4)
	binary.BigEndian.PutUint32(ip, value)
	return ip.String()
}
