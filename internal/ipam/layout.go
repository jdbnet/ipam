package ipam

import (
	"sort"
	"strings"
)

type SubnetRef struct {
	ID        int64
	Name      string
	CIDR      string
	Site      string
	SortOrder int
}

type LayoutUpdate struct {
	ID        int64
	Site      string
	SortOrder int
}

type AuditEvent struct {
	Action   string
	Details  string
	SubnetID *int64
}

func NormalizeSite(site string) string {
	if site == "" {
		return "Unassigned"
	}
	return site
}

func LayoutSiteLabel(site string) string {
	trimmed := strings.TrimSpace(site)
	if trimmed == "" || trimmed == "Unassigned" {
		return "Unassigned"
	}
	return trimmed
}

func LayoutSiteDB(site string) *string {
	label := LayoutSiteLabel(site)
	if label == "Unassigned" {
		return nil
	}
	return &label
}

func DeriveSiteOrder(sites []string, saved []string) []string {
	present := map[string]struct{}{}
	for _, site := range sites {
		present[NormalizeSite(site)] = struct{}{}
	}
	ordered := make([]string, 0, len(saved))
	seen := map[string]struct{}{}
	for _, site := range saved {
		if _, ok := present[site]; ok {
			if _, dup := seen[site]; dup {
				continue
			}
			ordered = append(ordered, site)
			seen[site] = struct{}{}
		}
	}
	remaining := make([]string, 0)
	for site := range present {
		if _, ok := seen[site]; !ok {
			remaining = append(remaining, site)
		}
	}
	sort.SliceStable(remaining, func(i, j int) bool {
		return siteLess(remaining[i], remaining[j])
	})
	return append(ordered, remaining...)
}

func SortSubnetRefs(items []SubnetRef, siteOrder []string) {
	sort.SliceStable(items, func(i, j int) bool {
		return subnetLess(items[i], items[j], siteOrder)
	})
}

func AuditLayoutChanges(old map[int64]SubnetRef, oldOrder []string, updates []LayoutUpdate, newOrder []string) []AuditEvent {
	next := map[int64]SubnetRef{}
	for _, entry := range updates {
		prev, ok := old[entry.ID]
		if !ok {
			continue
		}
		next[entry.ID] = SubnetRef{
			ID:        entry.ID,
			Name:      prev.Name,
			CIDR:      prev.CIDR,
			Site:      LayoutSiteLabel(entry.Site),
			SortOrder: entry.SortOrder,
		}
	}
	var events []AuditEvent
	if !sameStrings(oldOrder, newOrder) {
		oldStr := "(default)"
		if len(oldOrder) > 0 {
			oldStr = strings.Join(oldOrder, ", ")
		}
		events = append(events, AuditEvent{
			Action:  "reorder_subnet_sites",
			Details: "Updated site order: " + oldStr + " \u2192 " + strings.Join(newOrder, ", "),
		})
	}
	for id, updated := range next {
		prev := old[id]
		if prev.Site != updated.Site {
			idCopy := id
			events = append(events, AuditEvent{
				Action:   "move_subnet_site",
				Details:  "Moved subnet " + prev.Name + " (" + prev.CIDR + ") from " + prev.Site + " to " + updated.Site,
				SubnetID: &idCopy,
			})
		}
	}
	sites := map[string]struct{}{}
	for _, info := range old {
		sites[info.Site] = struct{}{}
	}
	for _, info := range next {
		sites[info.Site] = struct{}{}
	}
	siteList := make([]string, 0, len(sites))
	for site := range sites {
		siteList = append(siteList, site)
	}
	sort.SliceStable(siteList, func(i, j int) bool { return siteLess(siteList[i], siteList[j]) })
	for _, site := range siteList {
		oldOrderIDs := idsAtSite(old, site)
		newOrderIDs := idsAtSite(next, site)
		newSet := map[int64]struct{}{}
		for _, id := range newOrderIDs {
			newSet[id] = struct{}{}
		}
		var unchanged []int64
		for _, id := range oldOrderIDs {
			if _, ok := newSet[id]; ok && next[id].Site == site {
				unchanged = append(unchanged, id)
			}
		}
		if len(unchanged) < 2 {
			continue
		}
		oldNames := make([]string, len(unchanged))
		for i, id := range unchanged {
			oldNames[i] = old[id].Name
		}
		sortedIDs := append([]int64(nil), unchanged...)
		sort.SliceStable(sortedIDs, func(i, j int) bool {
			a, b := next[sortedIDs[i]], next[sortedIDs[j]]
			if a.SortOrder != b.SortOrder {
				return a.SortOrder < b.SortOrder
			}
			return strings.ToLower(a.Name) < strings.ToLower(b.Name)
		})
		newNames := make([]string, len(sortedIDs))
		for i, id := range sortedIDs {
			newNames[i] = next[id].Name
		}
		if !sameStrings(oldNames, newNames) {
			events = append(events, AuditEvent{
				Action:  "reorder_subnets",
				Details: "Reordered subnets in " + site + ": " + strings.Join(oldNames, ", ") + " \u2192 " + strings.Join(newNames, ", "),
			})
		}
	}
	return events
}

func idsAtSite(items map[int64]SubnetRef, site string) []int64 {
	type pair struct {
		id   int64
		info SubnetRef
	}
	var list []pair
	for id, info := range items {
		if info.Site == site {
			list = append(list, pair{id, info})
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].info.SortOrder != list[j].info.SortOrder {
			return list[i].info.SortOrder < list[j].info.SortOrder
		}
		return strings.ToLower(list[i].info.Name) < strings.ToLower(list[j].info.Name)
	})
	out := make([]int64, len(list))
	for i, item := range list {
		out[i] = item.id
	}
	return out
}

func siteLess(a, b string) bool {
	aUnassigned := a == "Unassigned"
	bUnassigned := b == "Unassigned"
	if aUnassigned != bUnassigned {
		return aUnassigned
	}
	return strings.ToLower(a) < strings.ToLower(b)
}

type siteRank struct {
	group int
	index int
	label string
}

func rankSite(site string, order []string) siteRank {
	normalized := NormalizeSite(site)
	for i, name := range order {
		if name == normalized {
			return siteRank{group: 0, index: i}
		}
	}
	if normalized == "Unassigned" {
		return siteRank{group: 1}
	}
	return siteRank{group: 2, label: normalized}
}

func subnetLess(a, b SubnetRef, order []string) bool {
	ra, rb := rankSite(a.Site, order), rankSite(b.Site, order)
	if ra.group != rb.group {
		return ra.group < rb.group
	}
	if ra.group == 2 && ra.label != rb.label {
		return ra.label < rb.label
	}
	if ra.group != 2 && ra.index != rb.index {
		return ra.index < rb.index
	}
	if a.SortOrder != b.SortOrder {
		return a.SortOrder < b.SortOrder
	}
	return strings.ToLower(a.Name) < strings.ToLower(b.Name)
}

func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
