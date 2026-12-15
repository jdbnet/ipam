import { Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideActivity, lucideDownload, lucideFileText, lucideHash, lucideUser, lucideX, lucideZap } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDatePickerImports } from '@spartan-ng/helm/date-picker';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { Api, errorMessage } from '../../core/api';
import { formatDay, fromIsoDate, parseApiTimestamp, toIsoDate } from '../../core/datetime';
import type { AuditEntry } from '../../core/models';
import { Empty, Pager, Search, Sparkline, StatCard, Trend, bucketLabels, buckets, initials } from '../../shared/kit';

const HOUR = 3_600_000;
const ALL = '__all__';

@Component({
  selector: 'app-audit',
  imports: [
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmDatePickerImports,
    HlmInputImports,
    HlmSelectImports,
    HlmTableImports,
    Empty,
    Pager,
    Search,
    Sparkline,
    StatCard,
    Trend,
  ],
  providers: [provideIcons({ lucideDownload, lucideX, lucideFileText, lucideActivity, lucideUser, lucideZap, lucideHash })],
  templateUrl: './audit.html',
})
export class Audit {
  private readonly api = inject(Api);
  readonly all = ALL;

  readonly items = signal<AuditEntry[]>([]);
  readonly total = signal(0);
  readonly pageIndex = signal(0);
  readonly pageSize = signal(50);
  readonly actions = signal<string[]>([]);
  readonly user = signal('');
  readonly action = signal(ALL);
  readonly from = signal('');
  readonly to = signal('');
  readonly loading = signal(true);
  /** A larger recent sample (newest first) for the KPI row, independent of paging. */
  readonly recent = signal<AuditEntry[]>([]);
  readonly now = signal(Date.now());

  readonly actionToString = (value: string) => (value === ALL ? 'All actions' : humanize(value));
  readonly humanize = humanize;
  readonly initials = initials;

  readonly filtered = computed(() => !!(this.user() || this.action() !== ALL || this.from() || this.to()));

  private readonly recentTimes = computed(() =>
    this.recent()
      .map((entry) => parseApiTimestamp(entry.timestamp)?.getTime())
      .filter((time): time is number => time !== undefined),
  );
  readonly hourly = computed(() => buckets(this.recentTimes(), 24, HOUR, this.now()));
  readonly hourlyLabels = computed(() => bucketLabels(24, HOUR, this.now()));
  readonly last24 = computed(() => this.hourly().reduce((sum, count) => sum + count, 0));
  readonly previous24 = computed(() => buckets(this.recentTimes(), 24, HOUR, this.now() - 24 * HOUR).reduce((sum, count) => sum + count, 0));

  readonly topUser = computed(() => top(this.recent().map((entry) => entry.user_name || 'System')));
  readonly topAction = computed(() => top(this.recent().map((entry) => entry.action)));

  readonly rows = computed(() =>
    this.items().map((entry) => {
      const date = parseApiTimestamp(entry.timestamp);
      return {
        ...entry,
        when: date ? date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : entry.timestamp || '',
        ago: date ? relative(date.getTime(), this.now()) : '',
        iso: date?.toISOString() ?? '',
      };
    }),
  );

  private userTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;

  constructor() {
    void this.boot();
  }

  exportUrl(): string {
    return this.api.auditExportUrl(this.query());
  }

  setUser(value: string): void {
    this.user.set(value);
    if (this.userTimer) clearTimeout(this.userTimer);
    this.userTimer = setTimeout(() => this.refilter(), 250);
  }

  setAction(value: string): void {
    this.action.set(value || ALL);
    this.refilter();
  }

  readonly today = new Date();
  readonly range = computed<[Date, Date] | undefined>(() => {
    const from = fromIsoDate(this.from());
    const to = fromIsoDate(this.to());
    return from && to ? [from, to] : undefined;
  });
  readonly formatRange = ([start, end]: [Date | null, Date | null]) =>
    start && end ? `${formatDay(start)} – ${formatDay(end)}` : start ? `${formatDay(start)} – …` : '';

  setRange(range: [Date, Date] | null): void {
    this.from.set(toIsoDate(range?.[0]));
    this.to.set(toIsoDate(range?.[1]));
    this.refilter();
  }

  clear(): void {
    this.user.set('');
    this.action.set(ALL);
    this.from.set('');
    this.to.set('');
    this.refilter();
  }

  setPage(index: number): void {
    this.pageIndex.set(index);
    void this.load();
  }

  setPageSize(size: number): void {
    this.pageSize.set(size);
    this.pageIndex.set(0);
    void this.load();
  }

  private refilter(): void {
    this.pageIndex.set(0);
    void this.load();
    void this.loadRecent();
  }

  private query() {
    return {
      user: this.user().trim(),
      action: this.action() === ALL ? '' : this.action(),
      from: this.from(),
      to: this.to(),
    };
  }

  private async boot(): Promise<void> {
    this.api
      .auditActions()
      .then((actions) => this.actions.set(actions))
      .catch(() => this.actions.set([]));
    await Promise.all([this.load(), this.loadRecent()]);
  }

  private async load(): Promise<void> {
    const generation = ++this.generation;
    this.loading.set(true);
    try {
      const data = await this.api.audit({ ...this.query(), limit: this.pageSize(), offset: this.pageIndex() * this.pageSize() });
      if (generation !== this.generation) return;
      this.items.set(data.items ?? []);
      this.total.set(data.total ?? 0);
      this.now.set(Date.now());
    } catch (err) {
      if (generation === this.generation) toast.error(errorMessage(err));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  private async loadRecent(): Promise<void> {
    try {
      const data = await this.api.audit({ ...this.query(), limit: 500, offset: 0 });
      this.recent.set(data.items ?? []);
    } catch {
      this.recent.set([]);
    }
  }
}

function humanize(action: string): string {
  const text = action.replace(/[_-]+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : action;
}

function top(values: string[]): { name: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: { name: string; count: number } | null = null;
  for (const [name, count] of counts) if (!best || count > best.count) best = { name, count };
  return best;
}

function relative(time: number, now: number): string {
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : '';
}
