package config

import (
	"log/slog"
	"net"
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

const (
	DefaultLogo   = "https://assets.jdbnet.co.uk/projects/ipam.png"
	DefaultAccent = "#1ebe8a"
)

type SSO struct {
	Enabled      bool
	Issuer       string
	ClientID     string
	ClientSecret string
}

type Config struct {
	SecretKey string
	MySQLHost string
	MySQLUser string
	MySQLPass string
	MySQLDB   string
	MySQLAddr string
	Port      string
	Version   string
	OrgName   string
	OrgLogo   string
	Root      string
	SSO       SSO
}

func Load() Config {
	_ = godotenv.Load()
	cfg := Config{
		SecretKey: env("SECRET_KEY", "changeme"),
		MySQLHost: env("MYSQL_HOST", "localhost"),
		MySQLUser: env("MYSQL_USER", "user"),
		MySQLPass: env("MYSQL_PASSWORD", "password"),
		MySQLDB:   env("MYSQL_DATABASE", "ipam"),
		Port:      env("PORT", "5000"),
		Version:   env("VERSION", "unknown"),
		OrgName:   strings.TrimSpace(os.Getenv("NAME")),
		OrgLogo:   strings.TrimSpace(os.Getenv("LOGO_PNG")),
		Root:      findRoot(),
		SSO: SSO{
			Enabled:      strings.EqualFold(os.Getenv("SSO_ENABLED"), "true"),
			Issuer:       os.Getenv("SSO_ISSUER_URL"),
			ClientID:     os.Getenv("SSO_CLIENT_ID"),
			ClientSecret: os.Getenv("SSO_CLIENT_SECRET"),
		},
	}
	cfg.MySQLAddr = mysqlAddr(cfg.MySQLHost)
	if _, err := strconv.Atoi(cfg.Port); err != nil || cfg.Port == "" {
		cfg.Port = "5000"
	}
	if cfg.SecretKey == "changeme" {
		slog.Warn("SECRET_KEY is the default; set a long random value before production use")
	}
	return cfg
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func mysqlAddr(host string) string {
	host = strings.TrimSpace(host)
	if host == "" {
		host = "localhost"
	}
	if strings.HasPrefix(host, "[") {
		if _, _, err := net.SplitHostPort(host); err == nil {
			return host
		}
		return host
	}
	if strings.Count(host, ":") == 1 {
		return host
	}
	return net.JoinHostPort(host, "3306")
}

func findRoot() string {
	if _, err := os.Stat("openapi.json"); err == nil {
		wd, err := os.Getwd()
		if err == nil {
			return wd
		}
	}
	if exe, err := os.Executable(); err == nil {
		dir := dirOf(exe)
		if _, err := os.Stat(dir + "/openapi.json"); err == nil {
			return dir
		}
	}
	wd, err := os.Getwd()
	if err != nil {
		return "."
	}
	return wd
}

func dirOf(path string) string {
	i := strings.LastIndex(path, "/")
	if i < 0 {
		return "."
	}
	if i == 0 {
		return "/"
	}
	return path[:i]
}
