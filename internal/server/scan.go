package server

import (
	"database/sql"
	"encoding/json"
	"math"
	"strings"
	"time"

	"github.com/jdbnet/ipam/internal/ipam"
)

func jsonObject(raw sql.NullString) map[string]any {
	if !raw.Valid || strings.TrimSpace(raw.String) == "" {
		return map[string]any{}
	}
	var value map[string]any
	if err := json.Unmarshal([]byte(raw.String), &value); err != nil || value == nil {
		return map[string]any{}
	}
	return value
}

func jsonAny(raw sql.NullString) any {
	if !raw.Valid {
		return nil
	}
	var value any
	if err := json.Unmarshal([]byte(raw.String), &value); err != nil {
		if strings.TrimSpace(raw.String) == "" {
			return raw.String
		}
		return map[string]any{}
	}
	return value
}

func strPtr(value sql.NullString) *string {
	if !value.Valid {
		return nil
	}
	text := value.String
	return &text
}

func intPtr(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	n := value.Int64
	return &n
}

func timePtr(value sql.NullTime) *string {
	return ipam.NullTimeString(value)
}

func timeString(value time.Time) string {
	return ipam.FormatTimestamp(value)
}

func round1(value float64) float64 {
	return math.Round(value*10) / 10
}

func placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimRight(strings.Repeat("?,", n), ",")
}

func idArgs(ids []int64) []any {
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	return args
}

func nonNilSlice[T any](items []T) []T {
	if items == nil {
		return []T{}
	}
	return items
}
