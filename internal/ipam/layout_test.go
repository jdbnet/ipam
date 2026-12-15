package ipam

import "testing"

func TestDeriveAndSortSites(t *testing.T) {
	order := DeriveSiteOrder([]string{"", "Lab", "Office", "Lab"}, []string{"Office", "Missing"})
	if stringsJoin(order) != "Office,Unassigned,Lab" {
		t.Fatalf("order = %v", order)
	}
	items := []SubnetRef{
		{ID: 1, Name: "B", Site: "Lab", SortOrder: 0},
		{ID: 2, Name: "A", Site: "Office", SortOrder: 1},
		{ID: 3, Name: "C", Site: "", SortOrder: 0},
	}
	SortSubnetRefs(items, order)
	if items[0].ID != 2 || items[1].ID != 3 || items[2].ID != 1 {
		t.Fatalf("sorted = %+v", items)
	}
}

func TestLayoutAudits(t *testing.T) {
	old := map[int64]SubnetRef{
		1: {ID: 1, Name: "A", CIDR: "10.0.0.0/24", Site: "Office", SortOrder: 0},
		2: {ID: 2, Name: "B", CIDR: "10.0.1.0/24", Site: "Office", SortOrder: 1},
	}
	events := AuditLayoutChanges(old, []string{"Office"}, []LayoutUpdate{
		{ID: 1, Site: "Lab", SortOrder: 0},
		{ID: 2, Site: "Office", SortOrder: 0},
	}, []string{"Lab", "Office"})
	if len(events) < 2 {
		t.Fatalf("events = %+v", events)
	}
	if events[0].Action != "reorder_subnet_sites" || events[0].Details != "Updated site order: Office \u2192 Lab, Office" {
		t.Fatalf("site event = %+v", events[0])
	}
	foundMove := false
	for _, event := range events {
		if event.Action == "move_subnet_site" && event.SubnetID != nil && *event.SubnetID == 1 {
			foundMove = true
		}
	}
	if !foundMove {
		t.Fatalf("missing move event in %+v", events)
	}
}

func stringsJoin(items []string) string {
	out := ""
	for i, item := range items {
		if i > 0 {
			out += ","
		}
		out += item
	}
	return out
}
