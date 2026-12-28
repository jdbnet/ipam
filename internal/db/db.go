package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/jdbnet/ipam/internal/config"
)

// Open connects to MySQL when a host is configured, and otherwise opens a SQLite file.
func Open(cfg config.Config) (*sql.DB, error) {
	if cfg.MySQLHost == "" {
		// Starting an empty SQLite database here would hide a mistake in the MySQL settings.
		if cfg.MySQLSettings {
			return nil, errors.New("MYSQL_HOST is not set; set it to use MySQL, or remove the other MYSQL_ variables to use SQLite")
		}
		database, err := openSQLite(cfg.SQLitePath)
		if err == nil {
			slog.Info("using SQLite", "path", cfg.SQLitePath)
		}
		return database, err
	}
	dsn := mysql.Config{
		User:                 cfg.MySQLUser,
		Passwd:               cfg.MySQLPass,
		Net:                  "tcp",
		Addr:                 cfg.MySQLAddr,
		DBName:               cfg.MySQLDB,
		ParseTime:            true,
		Loc:                  time.UTC,
		AllowNativePasswords: true,
		Params: map[string]string{
			"charset": "utf8mb4",
		},
	}
	database, err := sql.Open("mysql", dsn.FormatDSN())
	if err != nil {
		return nil, err
	}
	database.SetMaxOpenConns(25)
	database.SetMaxIdleConns(5)
	database.SetConnMaxLifetime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := database.PingContext(ctx); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("connect to mysql: %w", err)
	}
	return database, nil
}
