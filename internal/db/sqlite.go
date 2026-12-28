package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"modernc.org/sqlite"
)

// The queries are shared with MySQL and sort addresses with INET_ATON.
func init() {
	sqlite.MustRegisterDeterministicScalarFunction("INET_ATON", 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		text, ok := args[0].(string)
		if !ok {
			return nil, nil
		}
		ip := net.ParseIP(text).To4()
		if ip == nil {
			return nil, nil
		}
		return int64(binary.BigEndian.Uint32(ip)), nil
	})
}

func openSQLite(path string) (*sql.DB, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("create sqlite directory: %w", err)
	}
	// Create the file first so that it, and the WAL files that copy its mode, are private.
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	switch {
	case err == nil:
		if err := file.Close(); err != nil {
			return nil, err
		}
	case !errors.Is(err, fs.ErrExist):
		return nil, fmt.Errorf("create sqlite database: %w", err)
	}
	query := url.Values{
		"_pragma": {"busy_timeout(10000)", "foreign_keys(1)", "journal_mode(WAL)"},
		// Take the write lock at BEGIN, so a transaction that reads and then writes cannot fail part way.
		"_txlock": {"immediate"},
	}
	database, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?"+query.Encode())
	if err != nil {
		return nil, err
	}
	database.SetMaxOpenConns(10)
	database.SetMaxIdleConns(5)
	if err := database.Ping(); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("open sqlite database %s: %w", path, err)
	}
	return database, nil
}

func isSQLite(database *sql.DB) bool {
	_, ok := database.Driver().(*sqlite.Driver)
	return ok
}

// sqliteSchema is the current shape of the MySQL schema in schema.go. Change both together.
// NOCASE matches the case-insensitive collation MySQL uses.
var sqliteSchema = []string{
	`CREATE TABLE IF NOT EXISTS Role (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE COLLATE NOCASE,
		description TEXT,
		require_2fa BOOLEAN DEFAULT FALSE
	)`,
	`CREATE TABLE IF NOT EXISTS User (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE,
		email TEXT NOT NULL UNIQUE COLLATE NOCASE,
		password TEXT NOT NULL,
		role_id INTEGER DEFAULT NULL REFERENCES Role(id),
		totp_secret TEXT DEFAULT NULL,
		totp_enabled BOOLEAN DEFAULT FALSE,
		backup_codes TEXT DEFAULT NULL,
		two_fa_setup_complete BOOLEAN DEFAULT FALSE
	)`,
	`CREATE TABLE IF NOT EXISTS Subnet (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE,
		cidr TEXT NOT NULL,
		site TEXT COLLATE NOCASE,
		custom_fields TEXT DEFAULT NULL,
		vlan_id INTEGER DEFAULT NULL,
		vlan_description TEXT DEFAULT NULL,
		vlan_notes TEXT DEFAULT NULL,
		sort_order INTEGER DEFAULT 0
	)`,
	`CREATE TABLE IF NOT EXISTS AuditLog (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER REFERENCES User(id) ON DELETE SET NULL,
		action TEXT NOT NULL,
		details TEXT,
		subnet_id INTEGER REFERENCES Subnet(id) ON DELETE SET NULL,
		timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS IPAddress (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		ip TEXT NOT NULL,
		hostname TEXT COLLATE NOCASE,
		subnet_id INTEGER NOT NULL REFERENCES Subnet(id),
		notes TEXT DEFAULT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS Device (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE,
		description TEXT,
		custom_fields TEXT DEFAULT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS DeviceIPAddress (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		device_id INTEGER NOT NULL REFERENCES Device(id),
		ip_id INTEGER NOT NULL REFERENCES IPAddress(id)
	)`,
	`CREATE TABLE IF NOT EXISTS DHCPPool (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		subnet_id INTEGER NOT NULL REFERENCES Subnet(id) ON DELETE CASCADE,
		start_ip TEXT NOT NULL,
		end_ip TEXT NOT NULL,
		excluded_ips TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS Rack (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE,
		site TEXT NOT NULL COLLATE NOCASE,
		height_u INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS RackDevice (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		rack_id INTEGER NOT NULL REFERENCES Rack(id) ON DELETE CASCADE,
		device_id INTEGER REFERENCES Device(id) ON DELETE CASCADE,
		position_u INTEGER NOT NULL,
		side TEXT NOT NULL COLLATE NOCASE CHECK (side IN ('front', 'back')),
		nonnet_device_name TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS Permission (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE COLLATE NOCASE,
		description TEXT,
		category TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS RolePermission (
		role_id INTEGER NOT NULL REFERENCES Role(id) ON DELETE CASCADE,
		permission_id INTEGER NOT NULL REFERENCES Permission(id) ON DELETE CASCADE,
		PRIMARY KEY (role_id, permission_id)
	)`,
	`CREATE TABLE IF NOT EXISTS Setting (
		setting_key TEXT PRIMARY KEY COLLATE NOCASE,
		value TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS Tag (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE COLLATE NOCASE,
		color TEXT DEFAULT '#6B7280',
		description TEXT,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS DeviceTag (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		device_id INTEGER NOT NULL REFERENCES Device(id) ON DELETE CASCADE,
		tag_id INTEGER NOT NULL REFERENCES Tag(id) ON DELETE CASCADE,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (device_id, tag_id)
	)`,
	`CREATE TABLE IF NOT EXISTS CustomFieldDefinition (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		entity_type TEXT NOT NULL COLLATE NOCASE CHECK (entity_type IN ('device', 'subnet')),
		name TEXT NOT NULL COLLATE NOCASE,
		field_key TEXT NOT NULL UNIQUE COLLATE NOCASE,
		field_type TEXT NOT NULL,
		required BOOLEAN DEFAULT FALSE,
		default_value TEXT,
		help_text TEXT,
		display_order INTEGER DEFAULT 0,
		validation_rules TEXT,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	// API keys are compared exactly, so token has no NOCASE.
	`CREATE TABLE IF NOT EXISTS ApiKey (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE,
		token TEXT NOT NULL UNIQUE,
		hint TEXT DEFAULT NULL,
		role_id INTEGER REFERENCES Role(id) ON DELETE SET NULL,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
}

func initSQLite(ctx context.Context, database *sql.DB) error {
	statements := append([]string{}, sqliteSchema...)
	for _, index := range indexes {
		// SQLite has no prefix indexes.
		cols := strings.ReplaceAll(index.cols, "(255)", "")
		statements = append(statements, fmt.Sprintf("CREATE INDEX IF NOT EXISTS %s ON %s(%s)", index.name, index.table, cols))
	}
	for _, stmt := range statements {
		if _, err := database.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	if err := seedAccess(ctx, database); err != nil {
		return err
	}
	return hashAPIKeys(ctx, database)
}
