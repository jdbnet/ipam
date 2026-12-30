import { Component, computed, inject, input, signal } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideActivity, lucideCircleGauge, lucideNetwork, lucideSquareDashed } from '@ng-icons/lucide';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HLM_CHART_THEME, HlmChartImports, hlmChartTooltip } from '@spartan-ng/helm/chart';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { areaY, defineChart, lineY } from '@tanstack/charts';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { parseApiTimestamp } from '../../core/datetime';
import { queryParam, queryState } from '../../core/query-state';
import type { DashboardStats, SubnetOverview } from '../../core/models';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import {
  ALERT_AT,
  CellLink,
  Count,
  Empty,
  Meter,
  SMOOTH,
  Search,
  Sparkline,
  StatCard,
  Status,
  Trend,
  WARN_AT,
  bucketLabels,
  buckets,
  plural,
  usageTone,
} from '../../shared/kit';

const HOUR = 3_600_000;
const col = createColumnHelper<DataTableFeatures, SubnetOverview>();

@Component({
  selector: 'app-status-cell',
  imports: [Status],
  template: `<app-status [tone]="tone()">{{ text() }}</app-status>`,
})
class StatusCell {
  readonly percent = input.required<number>();
  readonly tone = computed(() => usageTone(this.percent()));
  readonly text = computed(() => ({ ok: 'Healthy', warn: 'Filling up', alert: 'Alerting' })[this.tone()]);
}

@Component({
  selector: 'app-dashboard',
  imports: [
    HlmCardImports,
    HlmChartImports,
    HlmTabsImports,
    DataTable,
    StatCard,
    Status,
    Trend,
    Sparkline,
    Meter,
    Count,
    Search,
    Empty,
  ],
  providers: [provideIcons({ lucideActivity, lucideCircleGauge, lucideNetwork, lucideSquareDashed })],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly stats = signal<DashboardStats | null>(null);
  readonly overview = signal<SubnetOverview[]>([]);
  readonly activity = signal<number[]>([]);
  readonly loadedAt = signal(0);
  readonly tab = signal<'all' | 'attention'>('all');
  readonly query = signal('');
  readonly page = signal(1);
  readonly sort = signal('');

  // ---- KPI: usage
  readonly usageTone = computed(() => usageTone(this.stats()?.utilization_percent ?? 0));
  readonly usageText = computed(() => ({ ok: 'Healthy', warn: 'Filling up', alert: 'Near full' })[this.usageTone()]);

  // ---- KPI: free space
  readonly roomiest = computed(() => [...this.overview()].sort((a, b) => b.available - a.available)[0]);
  readonly tightest = computed(() => [...this.overview()].sort((a, b) => a.available - b.available)[0]);

  // ---- KPI: subnets
  readonly alerting = computed(() => this.overview().filter((row) => row.utilization >= ALERT_AT));
  readonly attention = computed(() => this.overview().filter((row) => row.utilization >= WARN_AT));
  readonly sites = computed(() => new Set(this.overview().map((row) => row.site || 'Unassigned')).size);
  readonly fullest = computed(() => [...this.overview()].sort((a, b) => b.utilization - a.utilization)[0]);

  // ---- KPI + chart: changes in the last 24 hours, hourly
  readonly hourly = computed(() => buckets(this.activity(), 24, HOUR, this.loadedAt()));
  readonly hourLabels = computed(() => bucketLabels(24, HOUR, this.loadedAt()));
  readonly changes = computed(() => this.hourly().reduce((sum, count) => sum + count, 0));
  readonly lastHalf = computed(() => this.hourly().slice(12).reduce((sum, count) => sum + count, 0));
  readonly firstHalf = computed(() => this.hourly().slice(0, 12).reduce((sum, count) => sum + count, 0));
  readonly busiest = computed(() => {
    const hours = this.hourly();
    const max = Math.max(0, ...hours);
    return max ? { label: this.hourLabels()[hours.indexOf(max)], count: max } : null;
  });

  // ---- capacity table
  readonly rows = computed(() => {
    const term = this.query().trim().toLowerCase();
    const source = this.tab() === 'attention' ? this.attention() : this.overview();
    return term
      ? source.filter((row) => `${row.name} ${row.cidr} ${row.site} ${row.vlan_id ?? ''}`.toLowerCase().includes(term))
      : source;
  });

  readonly columns = col.columns([
    col.accessor('name', {
      header: 'Subnet',
      sortFn: 'alphanumeric',
      cell: ({ row }) =>
        flexRenderComponent(CellLink, {
          inputs: {
            link: ['/subnets', row.original.id],
            label: row.original.name,
            hint: [row.original.site, row.original.vlan_id ? `VLAN ${row.original.vlan_id}` : ''].filter(Boolean).join(' · '),
          },
        }),
    }),
    col.accessor('cidr', {
      header: 'Prefix',
      sortFn: 'alphanumeric',
      meta: { className: 'font-mono text-soft' },
    }),
    col.accessor('utilization', {
      header: 'Usage',
      sortFn: 'basic',
      meta: { className: 'w-[32%] min-w-40' },
      cell: ({ getValue, row }) =>
        flexRenderComponent(Meter, { inputs: { value: getValue(), label: `${row.original.name} usage` } }),
    }),
    col.accessor('available', {
      header: 'Free',
      sortFn: 'basic',
      meta: { className: 'tabular-nums text-end' },
    }),
    col.display({
      id: 'status',
      header: 'Status',
      cell: ({ row }) => flexRenderComponent(StatusCell, { inputs: { percent: row.original.utilization } }),
    }),
  ]);

  readonly activityChart = computed(() => {
    const labels = this.hourLabels();
    const rows = this.hourly().map((count, i) => ({ time: labels[i], count }));
    const max = Math.max(1, ...this.hourly());
    return {
      definition: defineChart(
        {
          marks: [
            areaY(rows, { x: 'time', y: 'count', fill: 'color-mix(in oklch, var(--chart-1) 18%, transparent)', curve: SMOOTH }),
            lineY(rows, { x: 'time', y: 'count', stroke: 'var(--chart-1)', strokeWidth: 2, curve: SMOOTH }),
          ],
          scales: {
            x: {
              scale: () => scalePoint<string>().domain(labels).padding(0.02),
              axis: { line: false, ticks: { size: 0, padding: 10 }, tickLabels: { thin: { minGap: 56 } } },
            },
            y: { scale: () => scaleLinear().domain([0, Math.ceil(max * 1.15)]), grid: true, axis: false },
          },
          theme: HLM_CHART_THEME,
        },
        {
          focus: 'group-x',
          tooltip: hlmChartTooltip({
            content: (points) => ({
              title: String(points[0]?.xValue ?? ''),
              rows: points.slice(0, 1).map((point) => ({
                label: 'Changes',
                value: String(point.yValue),
                color: 'var(--chart-1)',
              })),
            }),
          }),
        },
      ),
      ariaLabel: `Changes recorded in the audit log, hourly, last 24 hours: ${this.changes()} in total`,
      height: 220,
    };
  });

  readonly plural = plural;
  readonly Math = Math;

  constructor() {
    queryState({
      show: queryParam(this.tab, 'all'),
      q: queryParam(this.query, ''),
      sort: queryParam(this.sort, ''),
      page: queryParam(this.page, 1),
    });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.dashboard();
      this.loadedAt.set(Math.ceil(Date.now() / HOUR) * HOUR);
      this.stats.set(data.stats);
      this.overview.set(data.subnet_overview ?? []);
      this.activity.set(
        (data.activity ?? [])
          .map((ts) => parseApiTimestamp(ts)?.getTime() ?? NaN)
          .filter((time) => Number.isFinite(time)),
      );
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
