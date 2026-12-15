export function parseApiTimestamp(ts?: string | null): Date | null {
  if (!ts) return null;
  const trimmed = ts.trim();
  if (!trimmed) return null;
  if (/GMT|Z|[+-]\d{2}:\d{2}$/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = new Date(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatLocalTime(ts?: string | null, fallback = ''): string {
  const parsed = parseApiTimestamp(ts);
  if (!parsed) return ts?.trim() || fallback;
  return parsed.toLocaleString();
}

export function bucketActivityByLocalHour(timestamps: string[]): { hour: number; count: number }[] {
  const counts = new Array<number>(24).fill(0);
  for (const ts of timestamps) {
    const parsed = parseApiTimestamp(ts);
    if (!parsed) continue;
    counts[parsed.getHours()] += 1;
  }
  return counts.map((count, hour) => ({ hour, count }));
}
