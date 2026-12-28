package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/go-sql-driver/mysql"
	"github.com/jdbnet/ipam/internal/auth"
)

func Init(ctx context.Context, database *sql.DB) error {
	if isSQLite(database) {
		return initSQLite(ctx, database)
	}
	statements := []string{
		`CREATE TABLE IF NOT EXISTS User (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL,
			email VARCHAR(255) NOT NULL UNIQUE,
			password VARCHAR(255) NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS Subnet (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL,
			cidr VARCHAR(255) NOT NULL,
			site VARCHAR(255)
		)`,
		`CREATE TABLE IF NOT EXISTS AuditLog (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			user_id INTEGER,
			action VARCHAR(255) NOT NULL,
			details TEXT,
			subnet_id INTEGER,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (user_id) REFERENCES User(id) ON DELETE SET NULL,
			FOREIGN KEY (subnet_id) REFERENCES Subnet(id) ON DELETE SET NULL
		)`,
		`CREATE TABLE IF NOT EXISTS IPAddress (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			ip VARCHAR(255) NOT NULL,
			hostname VARCHAR(255),
			subnet_id INTEGER NOT NULL,
			FOREIGN KEY (subnet_id) REFERENCES Subnet (id)
		)`,
		`CREATE TABLE IF NOT EXISTS Device (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL,
			description TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS DeviceIPAddress (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			device_id INTEGER NOT NULL,
			ip_id INTEGER NOT NULL,
			FOREIGN KEY (device_id) REFERENCES Device (id),
			FOREIGN KEY (ip_id) REFERENCES IPAddress (id)
		)`,
		`CREATE TABLE IF NOT EXISTS DHCPPool (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			subnet_id INTEGER NOT NULL,
			start_ip VARCHAR(255) NOT NULL,
			end_ip VARCHAR(255) NOT NULL,
			excluded_ips TEXT,
			FOREIGN KEY (subnet_id) REFERENCES Subnet(id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS Rack (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL,
			site VARCHAR(255) NOT NULL,
			height_u INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS RackDevice (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			rack_id INTEGER NOT NULL,
			device_id INTEGER,
			position_u INTEGER NOT NULL,
			side ENUM('front', 'back') NOT NULL,
			nonnet_device_name VARCHAR(255),
			FOREIGN KEY (rack_id) REFERENCES Rack(id) ON DELETE CASCADE,
			FOREIGN KEY (device_id) REFERENCES Device(id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS Role (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL UNIQUE,
			description TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS Permission (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL UNIQUE,
			description TEXT,
			category VARCHAR(255)
		)`,
		`CREATE TABLE IF NOT EXISTS RolePermission (
			role_id INTEGER NOT NULL,
			permission_id INTEGER NOT NULL,
			PRIMARY KEY (role_id, permission_id),
			FOREIGN KEY (role_id) REFERENCES Role(id) ON DELETE CASCADE,
			FOREIGN KEY (permission_id) REFERENCES Permission(id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS Setting (
			setting_key VARCHAR(255) PRIMARY KEY,
			value TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS Tag (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			name VARCHAR(255) NOT NULL UNIQUE,
			color VARCHAR(7) DEFAULT '#6B7280',
			description TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS DeviceTag (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			device_id INTEGER NOT NULL,
			tag_id INTEGER NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			UNIQUE KEY unique_device_tag (device_id, tag_id),
			FOREIGN KEY (device_id) REFERENCES Device(id) ON DELETE CASCADE,
			FOREIGN KEY (tag_id) REFERENCES Tag(id) ON DELETE CASCADE
		)`,
		`CREATE TABLE IF NOT EXISTS CustomFieldDefinition (
			id INTEGER PRIMARY KEY AUTO_INCREMENT,
			entity_type ENUM('device', 'subnet') NOT NULL,
			name VARCHAR(255) NOT NULL,
			field_key VARCHAR(255) NOT NULL UNIQUE,
			field_type VARCHAR(50) NOT NULL,
			required BOOLEAN DEFAULT FALSE,
			default_value TEXT,
			help_text TEXT,
			display_order INTEGER DEFAULT 0,
			validation_rules TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
		)`,
	}
	for _, stmt := range statements {
		if _, err := database.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	if err := ensureUserColumns(ctx, database); err != nil {
		return err
	}
	if err := ensureAuditFKs(ctx, database); err != nil {
		return err
	}
	if err := ensureDeviceColumns(ctx, database); err != nil {
		return err
	}
	if err := ensureSubnetColumns(ctx, database); err != nil {
		return err
	}
	if err := ensureIPColumns(ctx, database); err != nil {
		return err
	}
	if err := seedAccess(ctx, database); err != nil {
		return err
	}
	if err := ensureIndexes(ctx, database); err != nil {
		return err
	}
	if err := runV2Migrations(ctx, database); err != nil {
		return err
	}
	if err := migrateAPIKeys(ctx, database); err != nil {
		return err
	}
	if err := addColumn(ctx, database, "ApiKey", "hint", "ALTER TABLE ApiKey ADD COLUMN hint VARCHAR(16) DEFAULT NULL"); err != nil {
		return err
	}
	return hashAPIKeys(ctx, database)
}

func ensureUserColumns(ctx context.Context, database *sql.DB) error {
	if err := addColumn(ctx, database, "User", "role_id", "ALTER TABLE User ADD COLUMN role_id INTEGER DEFAULT NULL"); err != nil {
		return err
	}
	if _, err := database.ExecContext(ctx, `ALTER TABLE User ADD CONSTRAINT fk_user_role FOREIGN KEY (role_id) REFERENCES Role(id)`); err != nil && !ignorableFK(err) {
		return err
	}
	columns := []struct{ name, stmt string }{
		{"totp_secret", "ALTER TABLE User ADD COLUMN totp_secret VARCHAR(255) DEFAULT NULL"},
		{"totp_enabled", "ALTER TABLE User ADD COLUMN totp_enabled BOOLEAN DEFAULT FALSE"},
		{"backup_codes", "ALTER TABLE User ADD COLUMN backup_codes TEXT DEFAULT NULL"},
		{"two_fa_setup_complete", "ALTER TABLE User ADD COLUMN two_fa_setup_complete BOOLEAN DEFAULT FALSE"},
	}
	for _, column := range columns {
		if err := addColumn(ctx, database, "User", column.name, column.stmt); err != nil {
			return err
		}
	}
	return addColumn(ctx, database, "Role", "require_2fa", "ALTER TABLE Role ADD COLUMN require_2fa BOOLEAN DEFAULT FALSE")
}

func ensureDeviceColumns(ctx context.Context, database *sql.DB) error {
	exists, err := columnExists(ctx, database, "Device", "custom_fields")
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	if _, err := database.ExecContext(ctx, `ALTER TABLE Device ADD COLUMN custom_fields TEXT DEFAULT NULL`); err != nil {
		return err
	}
	_, err = database.ExecContext(ctx, `UPDATE Device SET custom_fields = '{}' WHERE custom_fields IS NULL`)
	return err
}

func ensureIPColumns(ctx context.Context, database *sql.DB) error {
	return addColumn(ctx, database, "IPAddress", "notes", "ALTER TABLE IPAddress ADD COLUMN notes TEXT DEFAULT NULL")
}

func ensureSubnetColumns(ctx context.Context, database *sql.DB) error {
	columns := []struct{ name, stmt string }{
		{"custom_fields", "ALTER TABLE Subnet ADD COLUMN custom_fields TEXT DEFAULT NULL"},
		{"vlan_id", "ALTER TABLE Subnet ADD COLUMN vlan_id INTEGER DEFAULT NULL"},
		{"vlan_description", "ALTER TABLE Subnet ADD COLUMN vlan_description VARCHAR(255) DEFAULT NULL"},
		{"vlan_notes", "ALTER TABLE Subnet ADD COLUMN vlan_notes TEXT DEFAULT NULL"},
	}
	for _, column := range columns {
		existed, err := columnExists(ctx, database, "Subnet", column.name)
		if err != nil {
			return err
		}
		if existed {
			continue
		}
		if _, err := database.ExecContext(ctx, column.stmt); err != nil {
			return err
		}
		if column.name == "custom_fields" {
			if _, err := database.ExecContext(ctx, `UPDATE Subnet SET custom_fields = '{}' WHERE custom_fields IS NULL`); err != nil {
				return err
			}
		}
	}
	exists, err := columnExists(ctx, database, "Subnet", "sort_order")
	if err != nil || exists {
		return err
	}
	if _, err := database.ExecContext(ctx, `ALTER TABLE Subnet ADD COLUMN sort_order INTEGER DEFAULT 0`); err != nil {
		return err
	}
	rows, err := database.QueryContext(ctx, `SELECT DISTINCT site FROM Subnet`)
	if err != nil {
		return err
	}
	var sites []sql.NullString
	for rows.Next() {
		var site sql.NullString
		if err := rows.Scan(&site); err != nil {
			rows.Close()
			return err
		}
		sites = append(sites, site)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, site := range sites {
		idRows, err := database.QueryContext(ctx, `SELECT id FROM Subnet WHERE site <=> ? ORDER BY name`, nullString(site))
		if err != nil {
			return err
		}
		var ids []int64
		for idRows.Next() {
			var id int64
			if err := idRows.Scan(&id); err != nil {
				idRows.Close()
				return err
			}
			ids = append(ids, id)
		}
		if err := idRows.Err(); err != nil {
			idRows.Close()
			return err
		}
		idRows.Close()
		for order, id := range ids {
			if _, err := database.ExecContext(ctx, `UPDATE Subnet SET sort_order = ? WHERE id = ?`, order, id); err != nil {
				return err
			}
		}
	}
	return nil
}

func ensureAuditFKs(ctx context.Context, database *sql.DB) error {
	recreateAuditFK(ctx, database, "user_id", "User", "fk_auditlog_user")
	recreateAuditFK(ctx, database, "subnet_id", "Subnet", "fk_auditlog_subnet")
	return nil
}

func recreateAuditFK(ctx context.Context, database *sql.DB, column, refTable, constraint string) {
	var name string
	err := database.QueryRowContext(ctx, `
		SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'AuditLog'
		AND COLUMN_NAME = ? AND REFERENCED_TABLE_NAME = ?`, column, refTable).Scan(&name)
	if err != nil {
		return
	}
	if _, err := database.ExecContext(ctx, `ALTER TABLE AuditLog DROP FOREIGN KEY `+quoteIdent(name)); err != nil {
		if !mysqlErrno(err, 1025, 1091) {
			slog.Warn("could not update AuditLog foreign key", "column", column, "err", err)
		}
		return
	}
	stmt := fmt.Sprintf(`ALTER TABLE AuditLog ADD CONSTRAINT %s FOREIGN KEY (%s) REFERENCES %s(id) ON DELETE SET NULL`,
		quoteIdent(constraint), quoteIdent(column), quoteIdent(refTable))
	if _, err := database.ExecContext(ctx, stmt); err != nil && !mysqlErrno(err, 1025, 1091) {
		slog.Warn("could not update AuditLog foreign key", "column", column, "err", err)
	}
}

func seedAccess(ctx context.Context, database *sql.DB) error {
	for _, perm := range permissions {
		var id int64
		err := database.QueryRowContext(ctx, `SELECT id FROM Permission WHERE name = ?`, perm.name).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			if _, err := database.ExecContext(ctx, `INSERT INTO Permission (name, description, category) VALUES (?, ?, ?)`, perm.name, perm.desc, perm.category); err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}
	}
	adminID, err := ensureRole(ctx, database, "admin", "Administrator with full access to all features")
	if err != nil {
		return err
	}
	userID, err := ensureRole(ctx, database, "user", "Standard user with access to most features except admin functions")
	if err != nil {
		return err
	}
	viewID, err := ensureRole(ctx, database, "view_only", "View-only user with read-only access to all pages")
	if err != nil {
		return err
	}
	rows, err := database.QueryContext(ctx, `SELECT id FROM Permission`)
	if err != nil {
		return err
	}
	var all []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		all = append(all, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, id := range all {
		if err := grant(ctx, database, adminID, id); err != nil {
			return err
		}
	}
	if err := grantNames(ctx, database, userID, userPermissions); err != nil {
		return err
	}
	if err := grantNames(ctx, database, viewID, viewPermissions); err != nil {
		return err
	}
	if _, err := database.ExecContext(ctx, `UPDATE User SET role_id = ? WHERE role_id IS NULL`, adminID); err != nil {
		return err
	}
	var count int
	if err := database.QueryRowContext(ctx, `SELECT COUNT(*) FROM User`).Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		hash, err := auth.HashPassword("password")
		if err != nil {
			return err
		}
		_, err = database.ExecContext(ctx, `INSERT INTO User (name, email, password, role_id) VALUES (?, ?, ?, ?)`,
			"admin", "admin@example.com", hash, adminID)
		return err
	}
	return nil
}

func migrateAPIKeys(ctx context.Context, database *sql.DB) error {
	if _, err := database.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS ApiKey (
		id INTEGER PRIMARY KEY AUTO_INCREMENT,
		name VARCHAR(255) NOT NULL,
		token VARCHAR(255) NOT NULL UNIQUE,
		role_id INTEGER,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		FOREIGN KEY (role_id) REFERENCES Role(id) ON DELETE SET NULL
	)`); err != nil {
		return fmt.Errorf("api keys: %w", err)
	}
	hasColumn, err := columnExists(ctx, database, "User", "api_key")
	if err != nil || !hasColumn {
		return err
	}
	if _, err := database.ExecContext(ctx, `
		INSERT INTO ApiKey (name, token, role_id)
		SELECT CONCAT(u.name, ' (migrated)'), u.api_key,
			(SELECT r.id FROM Role r WHERE r.id = u.role_id)
		FROM User u
		WHERE u.api_key IS NOT NULL AND u.api_key <> ''
		AND NOT EXISTS (SELECT 1 FROM ApiKey k WHERE BINARY k.token = BINARY u.api_key)`); err != nil {
		return fmt.Errorf("migrate api keys: %w", err)
	}
	if _, err := database.ExecContext(ctx, `ALTER TABLE User DROP COLUMN api_key`); err != nil {
		return fmt.Errorf("drop user api_key: %w", err)
	}
	slog.Info("Moved user API keys onto workspace keys")
	return nil
}

var indexes = []struct{ name, table, cols string }{
	{"idx_ipaddress_subnet_id", "IPAddress", "subnet_id"},
	{"idx_ipaddress_hostname", "IPAddress", "hostname"},
	{"idx_ipaddress_ip", "IPAddress", "ip"},
	{"idx_ipaddress_subnet_hostname", "IPAddress", "subnet_id, hostname"},
	{"idx_ipaddress_notes", "IPAddress", "notes(255)"},
	{"idx_deviceipaddress_device_id", "DeviceIPAddress", "device_id"},
	{"idx_deviceipaddress_ip_id", "DeviceIPAddress", "ip_id"},
	{"idx_deviceipaddress_device_ip", "DeviceIPAddress", "device_id, ip_id"},
	{"idx_auditlog_timestamp", "AuditLog", "timestamp"},
	{"idx_auditlog_user_id", "AuditLog", "user_id"},
	{"idx_auditlog_subnet_id", "AuditLog", "subnet_id"},
	{"idx_auditlog_action", "AuditLog", "action"},
	{"idx_auditlog_user_timestamp", "AuditLog", "user_id, timestamp"},
	{"idx_auditlog_subnet_timestamp", "AuditLog", "subnet_id, timestamp"},
	{"idx_subnet_site", "Subnet", "site"},
	{"idx_subnet_site_name", "Subnet", "site, name"},
	{"idx_devicetag_device_id", "DeviceTag", "device_id"},
	{"idx_devicetag_tag_id", "DeviceTag", "tag_id"},
	{"idx_dhcppool_subnet_id", "DHCPPool", "subnet_id"},
	{"idx_rackdevice_rack_id", "RackDevice", "rack_id"},
	{"idx_rackdevice_device_id", "RackDevice", "device_id"},
	{"idx_rackdevice_rack_side", "RackDevice", "rack_id, side"},
	{"idx_user_role_id", "User", "role_id"},
	{"idx_customfield_entity_type", "CustomFieldDefinition", "entity_type"},
	{"idx_customfield_field_key", "CustomFieldDefinition", "field_key"},
	{"idx_customfield_entity_order", "CustomFieldDefinition", "entity_type, display_order"},
}

// hashAPIKeys replaces keys stored in plain text with their hashes. A row with
// no hint has not been hashed; one statement sets both, so none is hashed twice.
func hashAPIKeys(ctx context.Context, database *sql.DB) error {
	rows, err := database.QueryContext(ctx, `SELECT id, token FROM ApiKey WHERE hint IS NULL`)
	if err != nil {
		return err
	}
	defer rows.Close()
	plain := map[int64]string{}
	for rows.Next() {
		var id int64
		var token string
		if err := rows.Scan(&id, &token); err != nil {
			return err
		}
		plain[id] = token
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()
	for id, token := range plain {
		if _, err := database.ExecContext(ctx, `UPDATE ApiKey SET token = ?, hint = ? WHERE id = ? AND hint IS NULL`,
			auth.HashAPIKey(token), auth.APIKeyHint(token), id); err != nil {
			return fmt.Errorf("hash api key: %w", err)
		}
	}
	if len(plain) > 0 {
		slog.Info("Hashed stored API keys", "count", len(plain))
	}
	return nil
}

func ensureIndexes(ctx context.Context, database *sql.DB) error {
	slog.Info("Creating database indexes for performance")
	for _, index := range indexes {
		var count int
		if err := database.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM information_schema.statistics
			WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?`, index.table, index.name).Scan(&count); err != nil {
			slog.Warn("could not check index", "index", index.name, "err", err)
			continue
		}
		if count > 0 {
			continue
		}
		stmt := fmt.Sprintf("CREATE INDEX %s ON %s(%s)", quoteIdent(index.name), quoteIdent(index.table), index.cols)
		if _, err := database.ExecContext(ctx, stmt); err != nil {
			slog.Warn("could not create index", "index", index.name, "err", err)
			continue
		}
		slog.Info("Created index", "index", index.name)
	}
	slog.Info("Database indexes created successfully")
	return nil
}

func runV2Migrations(ctx context.Context, database *sql.DB) error {
	slog.Info("Running v2 database migrations")
	if _, err := database.ExecContext(ctx, `DROP TABLE IF EXISTS FeatureFlags`); err != nil {
		return err
	}
	exists, err := columnExists(ctx, database, "CustomFieldDefinition", "searchable")
	if err != nil {
		return err
	}
	if exists {
		if _, err := database.ExecContext(ctx, `ALTER TABLE CustomFieldDefinition DROP COLUMN searchable`); err != nil {
			return err
		}
		slog.Info("Dropped CustomFieldDefinition.searchable column")
	}
	if err := dropPermission(ctx, database, "view_help"); err != nil {
		return err
	}
	hasType, err := columnExists(ctx, database, "Device", "device_type_id")
	if err != nil {
		return err
	}
	if hasType {
		rows, err := database.QueryContext(ctx, `
			SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
			WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Device'
			AND COLUMN_NAME = 'device_type_id' AND REFERENCED_TABLE_NAME IS NOT NULL`)
		if err != nil {
			return err
		}
		var names []string
		for rows.Next() {
			var name string
			if err := rows.Scan(&name); err != nil {
				rows.Close()
				return err
			}
			names = append(names, name)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, name := range names {
			if _, err := database.ExecContext(ctx, `ALTER TABLE Device DROP FOREIGN KEY `+quoteIdent(name)); err != nil {
				return err
			}
		}
		if _, err := database.ExecContext(ctx, `ALTER TABLE Device DROP COLUMN device_type_id`); err != nil {
			return err
		}
		slog.Info("Dropped Device.device_type_id column")
	}
	var table string
	if err := database.QueryRowContext(ctx, `SHOW TABLES LIKE 'DeviceType'`).Scan(&table); err == nil {
		if _, err := database.ExecContext(ctx, `DROP TABLE DeviceType`); err != nil {
			return err
		}
		slog.Info("Dropped DeviceType table")
	} else if err != sql.ErrNoRows {
		return err
	}
	for _, name := range []string{
		"view_device_types", "view_device_type_stats", "view_devices_by_type",
		"add_device_type", "edit_device_type", "delete_device_type",
	} {
		if err := dropPermission(ctx, database, name); err != nil {
			return err
		}
	}
	slog.Info("v2 database migrations complete")
	return nil
}

func dropPermission(ctx context.Context, database *sql.DB, name string) error {
	var id int64
	err := database.QueryRowContext(ctx, `SELECT id FROM Permission WHERE name = ?`, name).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := database.ExecContext(ctx, `DELETE FROM RolePermission WHERE permission_id = ?`, id); err != nil {
		return err
	}
	if _, err := database.ExecContext(ctx, `DELETE FROM Permission WHERE id = ?`, id); err != nil {
		return err
	}
	slog.Info("Removed orphaned permission", "permission", name)
	return nil
}

func ensureRole(ctx context.Context, database *sql.DB, name, description string) (int64, error) {
	var id int64
	err := database.QueryRowContext(ctx, `SELECT id FROM Role WHERE name = ?`, name).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != sql.ErrNoRows {
		return 0, err
	}
	res, err := database.ExecContext(ctx, `INSERT INTO Role (name, description) VALUES (?, ?)`, name, description)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func grant(ctx context.Context, database *sql.DB, roleID, permID int64) error {
	var existing int64
	err := database.QueryRowContext(ctx, `SELECT role_id FROM RolePermission WHERE role_id = ? AND permission_id = ?`, roleID, permID).Scan(&existing)
	if err == nil {
		return nil
	}
	if err != sql.ErrNoRows {
		return err
	}
	_, err = database.ExecContext(ctx, `INSERT INTO RolePermission (role_id, permission_id) VALUES (?, ?)`, roleID, permID)
	return err
}

func grantNames(ctx context.Context, database *sql.DB, roleID int64, names []string) error {
	for _, name := range names {
		var id int64
		err := database.QueryRowContext(ctx, `SELECT id FROM Permission WHERE name = ?`, name).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		if err := grant(ctx, database, roleID, id); err != nil {
			return err
		}
	}
	return nil
}

func addColumn(ctx context.Context, database *sql.DB, table, column, stmt string) error {
	exists, err := columnExists(ctx, database, table, column)
	if err != nil || exists {
		return err
	}
	_, err = database.ExecContext(ctx, stmt)
	return err
}

func columnExists(ctx context.Context, database *sql.DB, table, column string) (bool, error) {
	var count int
	err := database.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
		table, column).Scan(&count)
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

func nullString(v sql.NullString) any {
	if v.Valid {
		return v.String
	}
	return nil
}

func quoteIdent(name string) string {
	return "`" + strings.ReplaceAll(name, "`", "``") + "`"
}

func ignorableFK(err error) bool {
	if mysqlErrno(err, 1061, 1826) {
		return true
	}
	return err != nil && strings.Contains(err.Error(), "Duplicate")
}

func mysqlErrno(err error, numbers ...uint16) bool {
	var me *mysql.MySQLError
	if err == nil || !errors.As(err, &me) {
		return false
	}
	for _, number := range numbers {
		if me.Number == number {
			return true
		}
	}
	return false
}
