package db

import (
	"context"
	"database/sql"
	"log/slog"
	"strings"

	"github.com/jdbnet/ipam/internal/ipam"
)

type Org struct {
	Name   string
	Logo   string
	Accent string
}

func LoadOrg(ctx context.Context, database *sql.DB, envName, envLogo string) (Org, error) {
	name, err := ipam.GetSetting(ctx, database, ipam.SettingOrgName)
	if err != nil {
		return Org{}, err
	}
	logo, err := ipam.GetSetting(ctx, database, ipam.SettingOrgLogo)
	if err != nil {
		return Org{}, err
	}
	accent, err := ipam.GetSetting(ctx, database, ipam.SettingAccent)
	if err != nil {
		return Org{}, err
	}
	name = strings.TrimSpace(name)
	logo = strings.TrimSpace(logo)
	accent = strings.TrimSpace(accent)
	if name == "" && strings.TrimSpace(envName) != "" {
		name = strings.TrimSpace(envName)
		if err := ipam.SetSetting(ctx, database, ipam.SettingOrgName, name); err != nil {
			return Org{}, err
		}
		slog.Info("Migrated organisation name from NAME env var to database")
	}
	if logo == "" && strings.TrimSpace(envLogo) != "" {
		logo = strings.TrimSpace(envLogo)
		if err := ipam.SetSetting(ctx, database, ipam.SettingOrgLogo, logo); err != nil {
			return Org{}, err
		}
		slog.Info("Migrated organisation logo from LOGO_PNG env var to database")
	}
	return Org{Name: name, Logo: logo, Accent: accent}, nil
}
