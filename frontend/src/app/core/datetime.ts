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

/** A local calendar date as yyyy-mm-dd, the format the API and custom fields store. */
export function toIsoDate(date: Date | null | undefined): string {
  if (!date) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Parses yyyy-mm-dd as a local date (not UTC midnight, which would shift the day). */
export function fromIsoDate(value: unknown): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** "15 Dec 2026" for date picker triggers. */
export function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
