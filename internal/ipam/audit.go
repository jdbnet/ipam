package ipam

import (
	"context"
	"database/sql"
	"time"
)

func AddAudit(ctx context.Context, q Querier, userID *int64, action, details string, subnetID *int64) error {
	ts := time.Now().UTC().Truncate(time.Second)
	var detail any
	if details != "" {
		detail = details
	}
	_, err := q.ExecContext(ctx, `
		INSERT INTO AuditLog (user_id, action, details, subnet_id, timestamp)
		VALUES (?, ?, ?, ?, ?)`, userID, action, detail, subnetID, ts)
	return err
}

func Int64Ptr(v int64) *int64 { return &v }

func FormatTimestamp(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format("2006-01-02 15:04:05")
}

func NullTimeString(t sql.NullTime) *string {
	if !t.Valid {
		return nil
	}
	s := FormatTimestamp(t.Time)
	return &s
}
