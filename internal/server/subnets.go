package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

type subnetItem struct {
	ID              int64          `json:"id"`
	Name            string         `json:"name"`
	CIDR            string         `json:"cidr"`
	Site            *string        `json:"site"`
	VLANID          *int64         `json:"vlan_id"`
	VLANDescription *string        `json:"vlan_description"`
	VLANNotes       *string        `json:"vlan_notes"`
	SortOrder       int64          `json:"sort_order"`
	CustomFields    map[string]any `json:"custom_fields"`
	Utilization     *float64       `json:"utilization,omitempty"`
	TotalIPs        *int64         `json:"total_ips,omitempty"`
	UsedIPs         *int64         `json:"used_ips,omitempty"`
	siteSort        string
	order           int
	nameSort        string
}

func (s *Server) listSubnets(w http.ResponseWriter, r *http.Request) {
	includeUtil := r.URL.Query().Get("include") == "utilization"
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT id, name, cidr, site, vlan_id, vlan_description, vlan_notes, custom_fields, sort_order FROM Subnet`)
	if err != nil {
		s.internal(w, err)
		return
	}
	itemsOut := []subnetItem{}
	sites := []string{}
	for rows.Next() {
		var item subnetItem
		var site, vlanDescription, vlanNotes, custom sql.NullString
		var vlan sql.NullInt64
		var sortOrder sql.NullInt64
		if err := rows.Scan(&item.ID, &item.Name, &item.CIDR, &site, &vlan, &vlanDescription, &vlanNotes, &custom, &sortOrder); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Site = strPtr(site)
		item.VLANID = intPtr(vlan)
		item.VLANDescription = strPtr(vlanDescription)
		item.VLANNotes = strPtr(vlanNotes)
		item.CustomFields = jsonObject(custom)
		if sortOrder.Valid {
			item.SortOrder = sortOrder.Int64
		}
		rawSite := ""
		if site.Valid {
			rawSite = site.String
		}
		item.siteSort = ipam.NormalizeSite(rawSite)
		item.order = int(item.SortOrder)
		item.nameSort = strings.ToLower(item.Name)
		sites = append(sites, rawSite)
		itemsOut = append(itemsOut, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	saved, err := ipam.GetSiteOrder(r.Context(), s.db)
	if err != nil {
		s.internal(w, err)
		return
	}
	order := ipam.DeriveSiteOrder(sites, saved)
	refs := make([]ipam.SubnetRef, len(itemsOut))
	for i, item := range itemsOut {
		refs[i] = ipam.SubnetRef{ID: item.ID, Name: item.Name, CIDR: item.CIDR, Site: item.siteSort, SortOrder: item.order}
	}
	ipam.SortSubnetRefs(refs, order)
	byID := map[int64]subnetItem{}
	for _, item := range itemsOut {
		byID[item.ID] = item
	}
	sorted := make([]subnetItem, 0, len(refs))
	for _, ref := range refs {
		sorted = append(sorted, byID[ref.ID])
	}
	if includeUtil {
		utils, err := loadUtilization(r.Context(), s.db)
		if err != nil {
			s.internal(w, err)
			return
		}
		for i := range sorted {
			u := utils[sorted[i].ID]
			percent := u.Percent
			total := u.Total
			used := u.Used
			sorted[i].Utilization = &percent
			sorted[i].TotalIPs = &total
			sorted[i].UsedIPs = &used
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": sorted, "site_order": order})
}

type utilization struct {
	Total, Assigned, DHCP, Used int64
	Percent                     float64
}

func loadUtilization(ctx context.Context, q ipam.Querier) (map[int64]utilization, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT ip.subnet_id,
		       COUNT(*),
		       CAST(COALESCE(SUM(CASE WHEN dia.ip_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS SIGNED),
		       CAST(COALESCE(SUM(CASE WHEN dia.ip_id IS NULL AND ip.hostname = 'DHCP' THEN 1 ELSE 0 END), 0) AS SIGNED)
		FROM IPAddress ip
		LEFT JOIN DeviceIPAddress dia ON ip.id = dia.ip_id
		GROUP BY ip.subnet_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]utilization{}
	for rows.Next() {
		var id, total, assigned, dhcp int64
		if err := rows.Scan(&id, &total, &assigned, &dhcp); err != nil {
			return nil, err
		}
		used := assigned + dhcp
		percent := 0.0
		if total > 0 {
			percent = round1(float64(used) / float64(total) * 100)
		}
		out[id] = utilization{Total: total, Assigned: assigned, DHCP: dhcp, Used: used, Percent: percent}
	}
	return out, rows.Err()
}

func (s *Server) getSubnet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name, cidr string
	var site, vlanDescription, vlanNotes sql.NullString
	var vlan sql.NullInt64
	err := s.db.QueryRowContext(r.Context(), `
		SELECT name, cidr, site, vlan_id, vlan_description, vlan_notes FROM Subnet WHERE id = ?`, id).
		Scan(&name, &cidr, &site, &vlan, &vlanDescription, &vlanNotes)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Subnet not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	type ipRow struct {
		ID          int64   `json:"id"`
		IP          string  `json:"ip"`
		Hostname    *string `json:"hostname"`
		Notes       *string `json:"notes"`
		DeviceID    *int64  `json:"device_id"`
		DeviceName  *string `json:"device_name"`
		Description *string `json:"description"`
	}
	addresses := []ipRow{}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT ip.id, ip.ip, ip.hostname, ip.notes, d.id, d.name, d.description
		FROM IPAddress ip
		LEFT JOIN DeviceIPAddress dia ON ip.id = dia.ip_id
		LEFT JOIN Device d ON dia.device_id = d.id
		WHERE ip.subnet_id = ?
		ORDER BY INET_ATON(ip.ip)`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	for rows.Next() {
		var item ipRow
		var hostname, notes, deviceName, description sql.NullString
		var deviceID sql.NullInt64
		if err := rows.Scan(&item.ID, &item.IP, &hostname, &notes, &deviceID, &deviceName, &description); err != nil {
			rows.Close()
			s.internal(w, err)
			return
		}
		item.Hostname = strPtr(hostname)
		item.Notes = strPtr(notes)
		item.DeviceID = intPtr(deviceID)
		item.DeviceName = strPtr(deviceName)
		item.Description = strPtr(description)
		addresses = append(addresses, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.internal(w, err)
		return
	}
	rows.Close()
	var raw sql.NullString
	if err := s.db.QueryRowContext(r.Context(), `SELECT custom_fields FROM Subnet WHERE id = ?`, id).Scan(&raw); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "cidr": cidr, "site": strPtr(site), "vlan_id": intPtr(vlan),
		"vlan_description": strPtr(vlanDescription), "vlan_notes": strPtr(vlanNotes),
		"ip_addresses": addresses, "custom_fields": jsonObject(raw),
	})
}

func (s *Server) nextFreeIP(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ips, found, err := s.freeIPs(r, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Subnet not found"})
		return
	}
	if len(ips) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "No free IP addresses available in this subnet"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": ips[0].ID, "ip": ips[0].IP})
}

func (s *Server) availableIPs(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	ips, found, err := s.freeIPs(r, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Subnet not found"})
		return
	}
	out := make([]map[string]any, 0, len(ips))
	for _, ip := range ips {
		out = append(out, map[string]any{"id": ip.ID, "ip": ip.IP})
	}
	writeJSON(w, http.StatusOK, items(out))
}

func (s *Server) freeIPs(r *http.Request, subnetID int64) ([]ipam.IPRef, bool, error) {
	var id int64
	err := s.db.QueryRowContext(r.Context(), `SELECT id FROM Subnet WHERE id = ?`, subnetID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	rows, err := s.db.QueryContext(r.Context(), `
		SELECT ip.id, ip.ip FROM IPAddress ip
		LEFT JOIN DeviceIPAddress dia ON ip.id = dia.ip_id
		WHERE ip.subnet_id = ? AND dia.ip_id IS NULL
		ORDER BY INET_ATON(ip.ip)`, subnetID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	ips := []ipam.IPRef{}
	for rows.Next() {
		var item ipam.IPRef
		if err := rows.Scan(&item.ID, &item.IP); err != nil {
			return nil, false, err
		}
		ips = append(ips, item)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	start, end, excluded, ok, err := ipam.DHCPPool(r.Context(), s.db, subnetID)
	if err != nil || !ok {
		return ips, true, err
	}
	return ipam.FilterOutsideDHCP(ips, start, end, excluded), true, nil
}

func (s *Server) createSubnet(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	if _, exists := body["name"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name and CIDR are required"})
		return
	}
	if _, exists := body["cidr"]; !exists {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Name and CIDR are required"})
		return
	}
	name := strVal(body["name"])
	cidr := strVal(body["cidr"])
	site := ""
	if value, exists := body["site"]; exists && value != nil {
		site = strVal(value)
	}
	vlanID, err := createVLAN(body)
	if err != nil {
		s.writeErr(w, err)
		return
	}
	description := optionalText(body, "vlan_description")
	notes := optionalText(body, "vlan_notes")
	user := userFrom(r.Context())
	var id int64
	err = s.withTx(r.Context(), func(tx *sql.Tx) error {
		created, err := ipam.CreateSubnet(r.Context(), tx, name, cidr, site, vlanID, description, notes, user.ID)
		id = created
		return err
	})
	if err != nil {
		s.writeErr(w, err)
		return
	}
	var desc any
	var note any
	if description != "" {
		desc = description
	}
	if notes != "" {
		note = notes
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "name": name, "cidr": cidr, "site": site, "vlan_id": vlanID,
		"vlan_description": desc, "vlan_notes": note,
	})
}

func createVLAN(body map[string]any) (*int64, error) {
	value, exists := body["vlan_id"]
	if !exists || !truthy(value) {
		return nil, nil
	}
	id, err := ipam.ValidateVLAN(strings.TrimSpace(strVal(value)))
	if err != nil {
		return nil, err
	}
	if id == 0 {
		return nil, nil
	}
	return &id, nil
}

func optionalText(body map[string]any, key string) string {
	value, exists := body[key]
	if !exists || !truthy(value) {
		return ""
	}
	return strings.TrimSpace(strVal(value))
}

func (s *Server) subnetLayout(w http.ResponseWriter, r *http.Request) {
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	siteOrderRaw, orderOK := body["site_order"].([]any)
	subnetRaw, subnetsOK := body["subnets"].([]any)
	if !orderOK || !subnetsOK {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "site_order and subnets arrays are required"})
		return
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(r.Context(), `SELECT id FROM Subnet`)
		if err != nil {
			return err
		}
		existing := map[int64]struct{}{}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			existing[id] = struct{}{}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		updates := make([]ipam.LayoutUpdate, 0, len(subnetRaw))
		seen := map[int64]struct{}{}
		for _, item := range subnetRaw {
			entry, ok := item.(map[string]any)
			if !ok {
				return errString(http.StatusBadRequest, "Each subnet entry requires an id")
			}
			if _, exists := entry["id"]; !exists {
				return errString(http.StatusBadRequest, "Each subnet entry requires an id")
			}
			id, ok := intVal(entry["id"])
			if !ok {
				return errString(http.StatusBadRequest, "Each subnet entry requires an id")
			}
			order := int64(0)
			if value, exists := entry["sort_order"]; exists {
				parsed, ok := intVal(value)
				if !ok {
					return errString(http.StatusBadRequest, "sort_order must be an integer")
				}
				order = parsed
			}
			site := ""
			if value, exists := entry["site"]; exists && value != nil {
				site = strVal(value)
			}
			updates = append(updates, ipam.LayoutUpdate{ID: id, Site: site, SortOrder: int(order)})
			seen[id] = struct{}{}
		}
		if len(seen) != len(existing) {
			return errString(http.StatusBadRequest, "subnets must include every subnet")
		}
		for id := range seen {
			if _, ok := existing[id]; !ok {
				return errString(http.StatusBadRequest, "subnets must include every subnet")
			}
		}
		oldRows, err := tx.QueryContext(r.Context(), `SELECT id, name, cidr, site, sort_order FROM Subnet`)
		if err != nil {
			return err
		}
		old := map[int64]ipam.SubnetRef{}
		for oldRows.Next() {
			var id int64
			var name, cidr string
			var site sql.NullString
			var order sql.NullInt64
			if err := oldRows.Scan(&id, &name, &cidr, &site, &order); err != nil {
				oldRows.Close()
				return err
			}
			raw := ""
			if site.Valid {
				raw = site.String
			}
			sortOrder := 0
			if order.Valid {
				sortOrder = int(order.Int64)
			}
			old[id] = ipam.SubnetRef{ID: id, Name: name, CIDR: cidr, Site: ipam.NormalizeSite(raw), SortOrder: sortOrder}
		}
		if err := oldRows.Err(); err != nil {
			oldRows.Close()
			return err
		}
		oldRows.Close()
		oldOrder, err := ipam.GetSiteOrder(r.Context(), tx)
		if err != nil {
			return err
		}
		for _, update := range updates {
			if _, err := tx.ExecContext(r.Context(), `UPDATE Subnet SET site = ?, sort_order = ? WHERE id = ?`, ipam.LayoutSiteDB(update.Site), update.SortOrder, update.ID); err != nil {
				return err
			}
		}
		present := map[string]struct{}{}
		for _, update := range updates {
			present[ipam.LayoutSiteLabel(update.Site)] = struct{}{}
		}
		pruned := []string{}
		for _, site := range siteOrderRaw {
			label := ipam.LayoutSiteLabel(strVal(site))
			if _, ok := present[label]; ok {
				pruned = append(pruned, label)
			}
		}
		var rest []string
		used := map[string]struct{}{}
		for _, site := range pruned {
			used[site] = struct{}{}
		}
		for site := range present {
			if _, ok := used[site]; !ok {
				rest = append(rest, site)
			}
		}
		sort.SliceStable(rest, func(i, j int) bool {
			return siteRankLess(rest[i], rest[j])
		})
		pruned = append(pruned, rest...)
		if err := ipam.SetSiteOrder(r.Context(), tx, pruned); err != nil {
			return err
		}
		for _, event := range ipam.AuditLayoutChanges(old, oldOrder, updates, pruned) {
			if err := ipam.AddAudit(r.Context(), tx, &user.ID, event.Action, event.Details, event.SubnetID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func siteRankLess(a, b string) bool {
	aUnassigned := a != "Unassigned"
	bUnassigned := b != "Unassigned"
	if aUnassigned != bUnassigned {
		return !aUnassigned
	}
	return strings.ToLower(a) < strings.ToLower(b)
}

func (s *Server) updateSubnet(w http.ResponseWriter, r *http.Request) {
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
	var response map[string]any
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var oldName, oldCIDR string
		var oldSite, oldDesc, oldNotes sql.NullString
		var oldVLAN sql.NullInt64
		err := tx.QueryRowContext(r.Context(), `SELECT name, cidr, site, vlan_id, vlan_description, vlan_notes FROM Subnet WHERE id = ?`, id).
			Scan(&oldName, &oldCIDR, &oldSite, &oldVLAN, &oldDesc, &oldNotes)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Subnet not found")
		}
		if err != nil {
			return err
		}
		newName, newCIDR := oldName, oldCIDR
		if value, exists := body["name"]; exists && value != nil {
			newName = strVal(value)
		}
		if value, exists := body["cidr"]; exists && value != nil {
			newCIDR = strVal(value)
		}
		var newSite any
		if oldSite.Valid {
			newSite = oldSite.String
		}
		if value, exists := body["site"]; exists {
			if value == nil {
				newSite = nil
			} else {
				newSite = strVal(value)
			}
		}
		newVLAN, err := updatedVLAN(body, oldVLAN)
		if err != nil {
			return err
		}
		newDesc := ""
		if oldDesc.Valid {
			newDesc = oldDesc.String
		}
		if _, exists := body["vlan_description"]; exists {
			newDesc = optionalText(body, "vlan_description")
		}
		newNotes := ""
		if oldNotes.Valid {
			newNotes = oldNotes.String
		}
		if _, exists := body["vlan_notes"]; exists {
			newNotes = optionalText(body, "vlan_notes")
		}
		sets := []string{}
		args := []any{}
		if newName != oldName {
			sets = append(sets, "name = ?")
			args = append(args, newName)
		}
		if newCIDR != oldCIDR {
			sets = append(sets, "cidr = ?")
			args = append(args, newCIDR)
		}
		oldSiteValue := ""
		if oldSite.Valid {
			oldSiteValue = oldSite.String
		}
		newSiteValue := ""
		if text, ok := newSite.(string); ok {
			newSiteValue = text
		}
		if newSiteValue != oldSiteValue || (newSite == nil) != !oldSite.Valid {
			sets = append(sets, "site = ?")
			args = append(args, newSite)
		}
		oldVLANValue := int64(0)
		oldVLANSet := oldVLAN.Valid
		if oldVLAN.Valid {
			oldVLANValue = oldVLAN.Int64
		}
		if (newVLAN == nil) != !oldVLANSet || (newVLAN != nil && *newVLAN != oldVLANValue) {
			sets = append(sets, "vlan_id = ?")
			args = append(args, newVLAN)
		}
		if newDesc != oldDesc.String && (newDesc != "" || oldDesc.Valid) {
			var stored any
			if newDesc != "" {
				stored = newDesc
			}
			sets = append(sets, "vlan_description = ?")
			args = append(args, stored)
		}
		if newNotes != oldNotes.String && (newNotes != "" || oldNotes.Valid) {
			var stored any
			if newNotes != "" {
				stored = newNotes
			}
			sets = append(sets, "vlan_notes = ?")
			args = append(args, stored)
		}
		// A save that names the CIDR also brings the addresses into line with it,
		// which repairs a subnet whose addresses were left on an earlier range.
		var renumbered ipam.Renumbering
		if value, exists := body["cidr"]; exists && value != nil {
			_, invalid := ipam.IPv4Hosts(newCIDR)
			// An unusable CIDR already stored must not block other edits.
			if invalid == nil || newCIDR != oldCIDR {
				if renumbered, err = ipam.Renumber(r.Context(), tx, id, newCIDR); err != nil {
					return err
				}
			}
		}
		if len(sets) == 0 && renumbered.None() {
			return errString(http.StatusBadRequest, "No changes to apply")
		}
		if len(sets) > 0 {
			args = append(args, id)
			if _, err := tx.ExecContext(r.Context(), `UPDATE Subnet SET `+joinSets(sets)+` WHERE id = ?`, args...); err != nil {
				return err
			}
		}
		siteLabel := "Unassigned"
		if newSiteValue != "" {
			siteLabel = newSiteValue
		}
		vlanInfo := ""
		if newVLAN != nil {
			vlanInfo = " (VLAN " + strconv.FormatInt(*newVLAN, 10) + ")"
		}
		details := "Edited subnet from " + oldName + " (" + oldCIDR + ") to " + newName + " (" + newCIDR + ") at site " + siteLabel + vlanInfo
		if !renumbered.None() {
			details += fmt.Sprintf("; addresses: %d renumbered, %d added, %d removed", renumbered.Changed, renumbered.Added, renumbered.Removed)
			if len(renumbered.Moved) > 0 {
				details += "; in use: " + strings.Join(renumbered.Moved, ", ")
			}
		}
		if err := ipam.AddAudit(r.Context(), tx, &user.ID, "edit_subnet", details, &id); err != nil {
			return err
		}
		var desc any
		var note any
		if newDesc != "" {
			desc = newDesc
		}
		if newNotes != "" {
			note = newNotes
		}
		var siteOut any = newSiteValue
		if newSite == nil {
			siteOut = nil
		}
		response = map[string]any{
			"message": "Subnet updated successfully",
			"subnet": map[string]any{
				"id": id, "name": newName, "cidr": newCIDR, "site": siteOut,
				"vlan_id": newVLAN, "vlan_description": desc, "vlan_notes": note,
			},
		}
		return nil
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, response)
}

func updatedVLAN(body map[string]any, old sql.NullInt64) (*int64, error) {
	value, present := body["vlan_id"]
	vlanStr := ""
	if present && value != nil {
		vlanStr = strings.TrimSpace(strVal(value))
	}
	if vlanStr != "" {
		id, err := ipam.ValidateVLAN(vlanStr)
		if err != nil {
			return nil, err
		}
		return &id, nil
	}
	if present && value == nil {
		return nil, nil
	}
	if old.Valid {
		id := old.Int64
		return &id, nil
	}
	return nil, nil
}

func (s *Server) deleteSubnet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	user := userFrom(r.Context())
	var name, cidr string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		err := tx.QueryRowContext(r.Context(), `SELECT name, cidr FROM Subnet WHERE id = ?`, id).Scan(&name, &cidr)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Subnet not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM DeviceIPAddress WHERE ip_id IN (SELECT id FROM IPAddress WHERE subnet_id = ?)`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM DHCPPool WHERE subnet_id = ?`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE AuditLog SET subnet_id = NULL WHERE subnet_id = ?`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM IPAddress WHERE subnet_id = ?`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM Subnet WHERE id = ?`, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "delete_subnet", "Deleted subnet "+name+" ("+cidr+")", nil)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "Subnet deleted successfully",
		"subnet":  map[string]any{"id": id, "name": name, "cidr": cidr},
	})
}

func (s *Server) exportSubnet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var name, cidr string
	err := s.db.QueryRowContext(r.Context(), `SELECT name, cidr FROM Subnet WHERE id = ?`, id).Scan(&name, &cidr)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Subnet not found"})
		return
	}
	if err != nil {
		s.internal(w, err)
		return
	}
	rows, err := subnetCSVRows(r, s.db, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	out := [][]string{{"IP Address", "Hostname", "Description"}}
	out = append(out, rows...)
	writeCSV(w, strings.ReplaceAll(name+"_"+cidr+".csv", "/", "_"), out)
}

func subnetCSVRows(r *http.Request, q ipam.Querier, subnetID int64) ([][]string, error) {
	rows, err := q.QueryContext(r.Context(), `
		SELECT ip.ip, ip.hostname, d.description, ip.notes
		FROM IPAddress ip
		LEFT JOIN DeviceIPAddress dia ON ip.id = dia.ip_id
		LEFT JOIN Device d ON dia.device_id = d.id
		WHERE ip.subnet_id = ?
		ORDER BY INET_ATON(ip.ip)`, subnetID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out [][]string
	for rows.Next() {
		var ip string
		var hostname, description, notes sql.NullString
		if err := rows.Scan(&ip, &hostname, &description, &notes); err != nil {
			return nil, err
		}
		host := ""
		if hostname.Valid {
			host = hostname.String
		}
		combined := ""
		if description.Valid {
			combined = description.String
		}
		if notes.Valid && notes.String != "" {
			if combined != "" {
				combined += "\n" + notes.String
			} else {
				combined = notes.String
			}
		}
		out = append(out, []string{ip, host, combined})
	}
	return out, rows.Err()
}

func (s *Server) getDHCP(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, start_ip, end_ip, excluded_ips FROM DHCPPool WHERE subnet_id = ?`, id)
	if err != nil {
		s.internal(w, err)
		return
	}
	defer rows.Close()
	pools := []map[string]any{}
	for rows.Next() {
		var poolID int64
		var start, end string
		var excluded sql.NullString
		if err := rows.Scan(&poolID, &start, &end, &excluded); err != nil {
			s.internal(w, err)
			return
		}
		pools = append(pools, map[string]any{"id": poolID, "start_ip": start, "end_ip": end, "excluded_ips": strPtr(excluded)})
	}
	if err := rows.Err(); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"pools": pools})
}

func (s *Server) setDHCP(w http.ResponseWriter, r *http.Request) {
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
	var result map[string]string
	var excludedList []string
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var name, cidr string
		err := tx.QueryRowContext(r.Context(), `SELECT name, cidr FROM Subnet WHERE id = ?`, id).Scan(&name, &cidr)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "Subnet not found")
		}
		if err != nil {
			return err
		}
		if truthy(body["remove"]) {
			return ipam.RemoveDHCP(r.Context(), tx, id, name, cidr, user.ID)
		}
		pools, ok := objectList(body["pools"])
		if !ok || len(pools) == 0 {
			return errString(http.StatusBadRequest, "pools array is required")
		}
		start := strVal(pools[0]["start_ip"])
		end := strVal(pools[0]["end_ip"])
		if start == "" || end == "" {
			return errString(http.StatusBadRequest, "start_ip and end_ip are required")
		}
		rawExcluded, exists := pools[0]["excluded_ips"]
		if exists {
			if _, ok := rawExcluded.([]any); !ok && rawExcluded != nil {
				return errString(http.StatusBadRequest, "excluded_ips must be a list of IP strings")
			}
		}
		for _, ip := range stringList(rawExcluded) {
			ip = strings.TrimSpace(ip)
			if ip != "" {
				excludedList = append(excludedList, ip)
			}
		}
		var poolID int64
		err = tx.QueryRowContext(r.Context(), `SELECT id FROM DHCPPool WHERE subnet_id = ?`, id).Scan(&poolID)
		isUpdate := err == nil
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		result, err = ipam.ConfigureDHCP(r.Context(), tx, id, start, end, strings.Join(excludedList, ","), name, cidr, user.ID, isUpdate)
		return err
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	if truthy(body["remove"]) {
		writeJSON(w, http.StatusOK, map[string]string{"message": "DHCP pool removed successfully"})
		return
	}
	if excludedList == nil {
		excludedList = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "DHCP pools configured successfully",
		"pool":    map[string]any{"start_ip": result["start_ip"], "end_ip": result["end_ip"], "excluded_ips": excludedList},
	})
}

func (s *Server) ipHistory(w http.ResponseWriter, r *http.Request) {
	address, err := url.PathUnescape(r.PathValue("ip"))
	if err != nil || address == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found"})
		return
	}
	history, err := ipam.IPHistory(r.Context(), s.db, nil, address)
	if err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": nonNilSlice(history), "ip": address})
}

func (s *Server) patchIPNotes(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	body, ok := s.body(w, r)
	if !ok {
		return
	}
	value, exists := body["notes"]
	if !exists || value == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "notes field required"})
		return
	}
	notes := strings.TrimSpace(strVal(value))
	var stored any
	if notes != "" {
		stored = notes
	}
	user := userFrom(r.Context())
	err := s.withTx(r.Context(), func(tx *sql.Tx) error {
		var ip string
		var subnetID int64
		err := tx.QueryRowContext(r.Context(), `SELECT ip, subnet_id FROM IPAddress WHERE id = ?`, id).Scan(&ip, &subnetID)
		if errors.Is(err, sql.ErrNoRows) {
			return errString(http.StatusNotFound, "IP not found")
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE IPAddress SET notes = ? WHERE id = ?`, stored, id); err != nil {
			return err
		}
		return ipam.AddAudit(r.Context(), tx, &user.ID, "update_ip_notes", "Updated notes for IP "+ip, &subnetID)
	})
	if err != nil {
		s.writePlain(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
