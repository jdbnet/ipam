package db

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/jdbnet/ipam/internal/config"
)

func Open(cfg config.Config) (*sql.DB, error) {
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
