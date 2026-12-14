package ipam

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

const (
	SettingOrgName   = "org_name"
	SettingOrgLogo   = "org_logo"
	SettingAccent    = "accent_color"
	SettingSiteOrder = "subnet_site_order"
)

func GetSetting(ctx context.Context, q Querier, key string) (string, error) {
	var value sql.NullString
	err := q.QueryRowContext(ctx, `SELECT value FROM Setting WHERE setting_key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !value.Valid {
		return "", nil
	}
	return value.String, nil
}

func SetSetting(ctx context.Context, q Querier, key, value string) error {
	_, err := q.ExecContext(ctx, `
		INSERT INTO Setting (setting_key, value) VALUES (?, ?)
		ON DUPLICATE KEY UPDATE value = ?`, key, value, value)
	return err
}

func GetSiteOrder(ctx context.Context, q Querier) ([]string, error) {
	raw, err := GetSetting(ctx, q, SettingSiteOrder)
	if err != nil || raw == "" {
		return []string{}, err
	}
	var data []any
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		return []string{}, nil
	}
	out := make([]string, 0, len(data))
	for _, item := range data {
		out = append(out, pythonStr(item))
	}
	return out, nil
}

func SetSiteOrder(ctx context.Context, q Querier, sites []string) error {
	if sites == nil {
		sites = []string{}
	}
	encoded, err := json.Marshal(sites)
	if err != nil {
		return err
	}
	return SetSetting(ctx, q, SettingSiteOrder, string(encoded))
}
