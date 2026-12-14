package ipam

import (
	"context"
	"fmt"
	"net"
)

var (
	ErrInvalidCIDR  = E(400, "Invalid CIDR format")
	ErrSubnetTooBig = E(400, "Subnet must be /24 or smaller")
)

// IPv4Hosts returns usable host addresses for an IPv4 CIDR.
// Prefixes shorter than /24 are rejected. /31 and /32 yield no hosts, matching ipaddress.hosts().
func IPv4Hosts(cidr string) ([]string, error) {
	_, network, err := net.ParseCIDR(cidr)
	if err != nil || network.IP.To4() == nil {
		return nil, ErrInvalidCIDR
	}
	ones, bits := network.Mask.Size()
	if bits != 32 {
		return nil, ErrInvalidCIDR
	}
	if ones < 24 {
		return nil, ErrSubnetTooBig
	}
	cur := dupIP(network.IP.To4())
	var all []net.IP
	for ip := dupIP(cur); network.Contains(ip); incIP(ip) {
		all = append(all, dupIP(ip))
	}
	if len(all) <= 2 {
		return []string{}, nil
	}
	hosts := make([]string, 0, len(all)-2)
	for _, ip := range all[1 : len(all)-1] {
		hosts = append(hosts, ip.String())
	}
	return hosts, nil
}

func dupIP(ip net.IP) net.IP {
	out := make(net.IP, len(ip))
	copy(out, ip)
	return out
}

func incIP(ip net.IP) {
	for i := len(ip) - 1; i >= 0; i-- {
		ip[i]++
		if ip[i] != 0 {
			break
		}
	}
}

func InsertHosts(ctx context.Context, q Querier, subnetID int64, hosts []string) error {
	const chunk = 100
	for start := 0; start < len(hosts); start += chunk {
		end := start + chunk
		if end > len(hosts) {
			end = len(hosts)
		}
		part := hosts[start:end]
		query := "INSERT INTO IPAddress (ip, subnet_id) VALUES "
		args := make([]any, 0, len(part)*2)
		for i, host := range part {
			if i > 0 {
				query += ","
			}
			query += "(?, ?)"
			args = append(args, host, subnetID)
		}
		if _, err := q.ExecContext(ctx, query, args...); err != nil {
			return fmt.Errorf("insert subnet addresses: %w", err)
		}
	}
	return nil
}
