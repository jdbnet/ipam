package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/config"
	"github.com/jdbnet/ipam/internal/db"
)

// TestDatabaseFlow drives the handlers against a real database. It uses a
// temporary SQLite file, or an empty MySQL database when IPAM_TEST_MYSQL_HOST is set.
func TestDatabaseFlow(t *testing.T) {
	cfg := config.Config{SecretKey: "test-secret", Root: t.TempDir(), SQLitePath: filepath.Join(t.TempDir(), "data", "ipam.db")}
	if host := os.Getenv("IPAM_TEST_MYSQL_HOST"); host != "" {
		cfg.MySQLHost, cfg.MySQLAddr = host, host
		cfg.MySQLUser = os.Getenv("IPAM_TEST_MYSQL_USER")
		cfg.MySQLPass = os.Getenv("IPAM_TEST_MYSQL_PASSWORD")
		cfg.MySQLDB = os.Getenv("IPAM_TEST_MYSQL_DATABASE")
	}
	database, err := db.Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	// Twice, as every start runs it.
	for range 2 {
		if err := db.Init(context.Background(), database); err != nil {
			t.Fatal(err)
		}
	}
	if cfg.MySQLHost == "" {
		info, err := os.Stat(cfg.SQLitePath)
		if err != nil || info.Mode().Perm() != 0o600 {
			t.Fatalf("database file: %v %v", info, err)
		}
	}

	server := httptest.NewServer(New(&cfg, database, "IPAM", "", "").Handler())
	defer server.Close()
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	call := func(method, path, body string, want int) string {
		t.Helper()
		req, err := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, _ := io.ReadAll(res.Body)
		if res.StatusCode != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.StatusCode, want, data)
		}
		return string(data)
	}
	contains := func(body string, parts ...string) {
		t.Helper()
		for _, part := range parts {
			if !strings.Contains(body, part) {
				t.Fatalf("missing %q in %s", part, body)
			}
		}
	}
	created := func(path, body string) string {
		t.Helper()
		var out struct {
			ID int64 `json:"id"`
		}
		status := http.StatusCreated
		data := call("POST", path, body, status)
		if err := json.Unmarshal([]byte(data), &out); err != nil || out.ID == 0 {
			t.Fatalf("POST %s: %s", path, data)
		}
		return strconv.FormatInt(out.ID, 10)
	}
	ipID := func(subnet, address string) string {
		t.Helper()
		var out struct {
			Addresses []struct {
				ID int64  `json:"id"`
				IP string `json:"ip"`
			} `json:"ip_addresses"`
		}
		if err := json.Unmarshal([]byte(call("GET", "/api/v3/subnets/"+subnet, "", 200)), &out); err != nil {
			t.Fatal(err)
		}
		// Numeric order, not text order: .2 comes before .10.
		if len(out.Addresses) != 254 || out.Addresses[1].IP != "192.0.2.2" || out.Addresses[9].IP != "192.0.2.10" {
			t.Fatalf("address order: %d %v", len(out.Addresses), out.Addresses[:10])
		}
		for _, item := range out.Addresses {
			if item.IP == address {
				return strconv.FormatInt(item.ID, 10)
			}
		}
		t.Fatalf("no address %s", address)
		return ""
	}

	// Email matches without regard to case, as it does on MySQL.
	call("POST", "/api/v3/auth/login", `{"email":"Admin@Example.com","password":"password"}`, 200)

	subnet := created("/api/v3/subnets", `{"name":"Office","cidr":"192.0.2.0/24","site":"HQ"}`)
	created("/api/v3/subnets", `{"name":"Spare","cidr":"198.51.100.0/30"}`)
	device := created("/api/v3/devices", `{"name":"router"}`)
	call("POST", "/api/v3/devices/"+device+"/ips", `{"ip_id":`+ipID(subnet, "192.0.2.10")+`}`, 201)
	call("POST", "/api/v3/subnets/"+subnet+"/dhcp", `{"pools":[{"start_ip":"192.0.2.100","end_ip":"192.0.2.110","excluded_ips":["192.0.2.105"]}]}`, 200)
	call("POST", "/api/v3/subnets/"+subnet+"/dhcp", `{"pools":[{"start_ip":"192.0.2.100","end_ip":"192.0.2.120"}]}`, 200)
	call("POST", "/api/v3/subnets/"+subnet+"/dhcp", `{"pools":[{"start_ip":"192.0.2.120","end_ip":"192.0.2.100"}]}`, 400)

	tag := created("/api/v3/tags", `{"name":"core","color":"#112233"}`)
	call("POST", "/api/v3/tags", `{"name":"CORE"}`, 400)
	call("POST", "/api/v3/devices/"+device+"/tags", `{"tag_id":`+tag+`}`, 200)

	rack := created("/api/v3/racks", `{"name":"R1","site":"HQ","height_u":42}`)
	call("POST", "/api/v3/racks/"+rack+"/devices", `{"device_id":`+device+`,"position_u":1,"side":"front"}`, 201)

	contains(call("GET", "/api/v3/dashboard", "", 200), `"subnet_count":2`, `"activity":["`)
	contains(call("GET", "/api/v3/search?q=ROUTER", "", 200), `"router"`, `"192.0.2.10"`)
	contains(call("GET", "/api/v3/devices?site=HQ", "", 200), `"router"`)
	contains(call("GET", "/api/v3/devices?site=Unassigned", "", 200), `"items":[]`)
	contains(call("GET", "/api/v3/devices/by-tag/core?format=simple", "", 200), `"192.0.2.10"`)
	contains(call("GET", "/api/v3/devices/by-tag/"+tag, "", 200), `"subnet_name":"Office"`)
	contains(call("GET", "/api/v3/tags", "", 200), `"device_count":1`, `"created_at":"2`)
	contains(call("GET", "/api/v3/subnets?include=utilization", "", 200), `"used_ips":22`)
	contains(call("GET", "/api/v3/ips/192.0.2.10/history", "", 200), `"assigned"`, `"timestamp":"2`)

	today := call("GET", "/api/v3/audit?limit=1", "", 200)
	var audit struct {
		Items []struct {
			Timestamp string `json:"timestamp"`
		} `json:"items"`
	}
	if err := json.Unmarshal([]byte(today), &audit); err != nil || len(audit.Items) != 1 || len(audit.Items[0].Timestamp) != 19 {
		t.Fatalf("audit: %s", today)
	}
	date := audit.Items[0].Timestamp[:10]
	contains(call("GET", "/api/v3/audit?action=add_subnet&from="+date+"&to="+date, "", 200), `"total":2`)
	contains(call("GET", "/api/v3/audit/export", "", 200), "add_subnet")

	// Saving a setting twice replaces it.
	call("PUT", "/api/v3/settings", `{"org_name":"First"}`, 200)
	call("PUT", "/api/v3/settings", `{"org_name":"Second"}`, 200)
	contains(call("GET", "/api/v3/settings", "", 200), "Second")

	// API keys are stored hashed, and only the key itself signs in.
	withKey := func(key string, want int) {
		t.Helper()
		req, err := http.NewRequest("GET", server.URL+"/api/v3/devices", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-API-Key", key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("key %q: got %d, want %d", key, res.StatusCode, want)
		}
	}
	newKey := func(data string) string {
		t.Helper()
		var out struct {
			Key string `json:"api_key"`
		}
		if err := json.Unmarshal([]byte(data), &out); err != nil || out.Key == "" {
			t.Fatalf("no key: %s", data)
		}
		return out.Key
	}
	stored := func(name string) string {
		t.Helper()
		var token string
		if err := database.QueryRow(`SELECT token FROM ApiKey WHERE name = ?`, name).Scan(&token); err != nil {
			t.Fatal(err)
		}
		return token
	}
	reinit := func() {
		t.Helper()
		if err := db.Init(context.Background(), database); err != nil {
			t.Fatal(err)
		}
	}
	key := newKey(call("POST", "/api/v3/api-keys", `{"name":"ci","role_id":1}`, 201))
	if stored("ci") != auth.HashAPIKey(key) {
		t.Fatal("key is not stored hashed")
	}
	withKey(key, 200)
	withKey(stored("ci"), 401)
	contains(call("GET", "/api/v3/api-keys", "", 200), `"created_at":"2`, `"hint":"`+auth.APIKeyHint(key)+`"`)
	next := newKey(call("POST", "/api/v3/api-keys/1/regenerate", "", 200))
	withKey(key, 401)
	withKey(next, 200)

	// A key saved in plain text by an earlier version is hashed on start and keeps working.
	if _, err := database.Exec(`INSERT INTO ApiKey (name, token, role_id) VALUES ('old', 'plain-old-key', 1)`); err != nil {
		t.Fatal(err)
	}
	reinit()
	reinit()
	if stored("old") != auth.HashAPIKey("plain-old-key") {
		t.Fatal("old key was not hashed")
	}
	withKey("plain-old-key", 200)

	// Version 1 kept keys on the user. Only MySQL installs can be that old.
	if cfg.MySQLHost != "" {
		for _, stmt := range []string{
			`ALTER TABLE User ADD COLUMN api_key VARCHAR(255) DEFAULT NULL`,
			`UPDATE User SET api_key = 'plain-user-key'`,
		} {
			if _, err := database.Exec(stmt); err != nil {
				t.Fatal(err)
			}
		}
		reinit()
		withKey("plain-user-key", 200)
	}

	// Changing the CIDR moves the addresses, keeping their rows.
	move := func(cidr string, want int) string {
		t.Helper()
		return call("PUT", "/api/v3/subnets/"+subnet, `{"name":"Office","cidr":"`+cidr+`"}`, want)
	}
	addresses := func() map[string]string {
		t.Helper()
		var out struct {
			Addresses []struct {
				ID       int64   `json:"id"`
				IP       string  `json:"ip"`
				Hostname *string `json:"hostname"`
				Notes    *string `json:"notes"`
				Device   *string `json:"device_name"`
			} `json:"ip_addresses"`
		}
		if err := json.Unmarshal([]byte(call("GET", "/api/v3/subnets/"+subnet, "", 200)), &out); err != nil {
			t.Fatal(err)
		}
		found := map[string]string{}
		for _, item := range out.Addresses {
			value := strconv.FormatInt(item.ID, 10)
			for _, text := range []*string{item.Hostname, item.Device, item.Notes} {
				if text != nil {
					value += " " + *text
				}
			}
			found[item.IP] = value
		}
		return found
	}
	call("PATCH", "/api/v3/ip-addresses/"+ipID(subnet, "192.0.2.10"), `{"notes":"gateway"}`, 200)
	call("POST", "/api/v3/subnets/"+subnet+"/dhcp", `{"pools":[{"start_ip":"192.0.2.100","end_ip":"192.0.2.120","excluded_ips":["192.0.2.105","192.0.2.200"]}]}`, 200)
	before := addresses()
	expect := func(count int, pairs ...string) {
		t.Helper()
		now := addresses()
		if len(now) != count {
			t.Fatalf("got %d addresses, want %d", len(now), count)
		}
		for i := 0; i < len(pairs); i += 2 {
			if now[pairs[i+1]] != before[pairs[i]] {
				t.Fatalf("%s is %q, want the row of %s, %q", pairs[i+1], now[pairs[i+1]], pairs[i], before[pairs[i]])
			}
		}
	}

	move("10.143.0.0/24", 200)
	expect(254, "192.0.2.10", "10.143.0.10", "192.0.2.100", "10.143.0.100", "192.0.2.254", "10.143.0.254")
	contains(call("GET", "/api/v3/subnets/"+subnet+"/dhcp", "", 200),
		`"start_ip":"10.143.0.100"`, `"end_ip":"10.143.0.120"`, `"excluded_ips":"10.143.0.105,10.143.0.200"`)
	contains(call("GET", "/api/v3/audit?action=edit_subnet", "", 200), "192.0.2.10 -\u003e 10.143.0.10")

	// A range too small for the pool, or for an address in use, changes nothing.
	contains(move("10.143.0.0/26", 400), "DHCP pool")
	contains(move("10.20.0.0/29", 400), "10.143.0.10")
	contains(move("10.143.0.128/25", 400), "10.143.0.10")
	move("10.143.0.0/16", 400)
	move("nonsense", 400)
	expect(254, "192.0.2.10", "10.143.0.10")
	contains(call("GET", "/api/v3/subnets/"+subnet, "", 200), `"cidr":"10.143.0.0/24"`)
	contains(call("GET", "/api/v3/subnets/"+subnet+"/dhcp", "", 200), `"start_ip":"10.143.0.100"`)

	// Resizing leaves addresses that are still in range where they are.
	move("10.143.0.0/25", 200)
	expect(126, "192.0.2.10", "10.143.0.10", "192.0.2.100", "10.143.0.100")
	contains(call("GET", "/api/v3/subnets/"+subnet+"/dhcp", "", 200), `"excluded_ips":"10.143.0.105"`)
	move("10.143.0.0/24", 200)
	expect(254, "192.0.2.10", "10.143.0.10")
	call("POST", "/api/v3/subnets/"+subnet+"/dhcp", `{"remove":true}`, 200)
	// A /26 that does not start on .0 keeps offsets when it moves.
	move("10.143.0.0/28", 200)
	move("10.9.9.64/26", 200)
	expect(62, "192.0.2.10", "10.9.9.74")
	move("10.8.8.0/26", 200)
	expect(62, "192.0.2.10", "10.8.8.10")

	// Saving a subnet whose addresses were left on an old range repairs it.
	if _, err := database.Exec(`UPDATE Subnet SET cidr = '10.7.7.0/24' WHERE id = ?`, subnet); err != nil {
		t.Fatal(err)
	}
	move("10.7.7.0/24", 200)
	expect(254, "192.0.2.10", "10.7.7.10")
	contains(move("10.7.7.0/24", 400), "No changes to apply")
	call("PUT", "/api/v2/subnets/"+subnet, `{"cidr":"192.0.2.0/24"}`, 200)
	expect(254, "192.0.2.10", "192.0.2.10")

	call("DELETE", "/api/v3/subnets/"+subnet, "", 200)
	call("DELETE", "/api/v3/devices/"+device, "", 200)
	call("DELETE", "/api/v3/tags/"+tag, "", 200)
	call("DELETE", "/api/v3/racks/"+rack, "", 200)
}
