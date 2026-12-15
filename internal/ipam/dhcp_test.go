package ipam

import "testing"

func TestFilterOutsideDHCP(t *testing.T) {
	ips := []IPRef{{1, "10.0.0.1"}, {2, "10.0.0.2"}, {3, "10.0.0.3"}, {4, "10.0.0.4"}, {5, "10.0.0.5"}}
	got := FilterOutsideDHCP(ips, "10.0.0.2", "10.0.0.4", "10.0.0.3")
	want := []string{"10.0.0.1", "10.0.0.3", "10.0.0.5"}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i].IP != want[i] {
			t.Fatalf("got %+v", got)
		}
	}
	all := []string{"10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"}
	if !dhcpReserved(all, "10.0.0.2", "10.0.0.2", "10.0.0.4", "10.0.0.3") {
		t.Fatal("expected start to be reserved")
	}
	if dhcpReserved(all, "10.0.0.3", "10.0.0.2", "10.0.0.4", "10.0.0.3") {
		t.Fatal("excluded address should not be reserved")
	}
	if dhcpReserved(all, "10.0.0.1", "10.0.0.2", "10.0.0.4", "") {
		t.Fatal("address before the pool should be free")
	}
}
