package ipam

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestIPv4Hosts(t *testing.T) {
	hosts, err := IPv4Hosts("10.0.0.5/30")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(hosts, ",") != "10.0.0.5,10.0.0.6" {
		t.Fatalf("hosts = %v", hosts)
	}
	hosts, err = IPv4Hosts("192.168.1.0/32")
	if err != nil || len(hosts) != 0 {
		t.Fatalf("hosts=%v err=%v", hosts, err)
	}
	wide, err := IPv4Hosts("10.0.0.0/24")
	if err != nil || len(wide) != 254 {
		t.Fatalf("len=%d err=%v", len(wide), err)
	}
	if _, err := IPv4Hosts("10.0.0.0/23"); err == nil || err.Error() != "Subnet must be /24 or smaller" {
		t.Fatalf("err=%v", err)
	}
	if _, err := IPv4Hosts("not-a-cidr"); err == nil || err.Error() != "Invalid CIDR format" {
		t.Fatalf("err=%v", err)
	}
}

func TestValidateVLAN(t *testing.T) {
	if _, err := ValidateVLAN(""); err != nil {
		t.Fatal(err)
	}
	n, err := ValidateVLAN("100")
	if err != nil || n != 100 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if _, err := ValidateVLAN("0"); err == nil {
		t.Fatal("expected range error")
	}
	if _, err := ValidateVLAN("nope"); err == nil {
		t.Fatal("expected integer error")
	}
}

func TestCustomFieldValidation(t *testing.T) {
	ok, msg := ValidateCustomField(FieldDef{Name: "Mail", FieldType: "email", Required: true}, "")
	if ok || msg != "Mail is required" {
		t.Fatalf("ok=%v msg=%q", ok, msg)
	}
	ok, msg = ValidateCustomField(FieldDef{FieldType: "email"}, "ada@example.com")
	if !ok {
		t.Fatal(msg)
	}
	ok, msg = ValidateCustomField(FieldDef{FieldType: "number", Rules: map[string]any{"min_value": json.Number("2")}}, "1")
	if ok || !strings.Contains(msg, "at least") {
		t.Fatalf("ok=%v msg=%q", ok, msg)
	}
	parsed := ParseCustomField("boolean", "yes")
	if parsed != true {
		t.Fatalf("parsed=%v", parsed)
	}
	if ParseCustomField("checkbox", false) != "False" {
		t.Fatalf("checkbox parse = %v", ParseCustomField("checkbox", false))
	}
}
