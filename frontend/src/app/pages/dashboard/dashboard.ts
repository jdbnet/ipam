import { Component, computed, inject, signal } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HLM_CHART_THEME, HlmChartImports, hlmChartTooltip } from '@spartan-ng/helm/chart';
import { barX, barY, defineChart } from '@tanstack/charts';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { bucketActivityByLocalHour } from '../../core/datetime';
import type { DashboardStats, SubnetOverview } from '../../core/models';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { TableBadge, TableLink, TableText } from '../../shared/data-table/cells';

const overviewColumns = createColumnHelper<DataTableFeatures, SubnetOverview>();

@Component({
  selector: 'app-dashboard',
  imports: [HlmCardImports, HlmChartImports, DataTable],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly stats = signal<DashboardStats | null>(null);
  readonly overview = signal<SubnetOverview[]>([]);
  readonly activity = signal<{ hour: number; count: number }[]>([]);

  readonly columns = computed(() =>
    overviewColumns.columns([
      overviewColumns.accessor('name', {
        header: 'Name',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(TableLink, {
            inputs: { link: ['/subnets', row.original.id], label: row.original.name },
          }),
      }),
      overviewColumns.accessor('cidr', {
        header: 'CIDR',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(TableText, { inputs: { text: getValue(), mono: true } }),
      }),
      overviewColumns.accessor('site', { header: 'Site', sortFn: 'alphanumeric' }),
      overviewColumns.accessor('utilization', {
        header: 'Used',
        sortFn: 'basic',
        cell: ({ getValue }) => `${getValue()}%`,
      }),
      overviewColumns.accessor('status', {
        header: 'Status',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) =>
          flexRenderComponent(TableBadge, {
            inputs: { text: getValue(), variant: getValue() === 'alerting' ? 'destructive' : 'secondary' },
          }),
      }),
    ]),
  );

  readonly activityChart = computed(() => {
    const rows = this.activity().map((point) => ({
      hour: `${String(point.hour).padStart(2, '0')}:00`,
      count: point.count,
    }));
    return {
      definition: defineChart(
        {
          marks: [
            barY(rows, {
              x: 'hour',
              y: 'count',
              key: 'hour',
              fill: 'var(--chart-2)',
              radius: 3,
              maxThickness: 16,
            }),
          ],
          scales: {
            x: {
              scale: () => scaleBand<string>().paddingInner(0.3).paddingOuter(0.04),
              axis: {
                line: false,
                ticks: { size: 0, padding: 8 },
                tickLabels: { thin: { minGap: 36 } },
              },
            },
            y: { scale: scaleLinear, grid: true, axis: false },
          },
          theme: HLM_CHART_THEME,
        },
        {
          focus: 'group-x',
          tooltip: hlmChartTooltip({
            content: (points) => ({
              title: String(points[0]?.xValue ?? ''),
              rows: points.map((point) => ({
                label: 'Events',
                value: String(point.yValue),
                color: point.color,
              })),
            }),
          }),
        },
      ),
      ariaLabel: 'Audit events in the last 24 hours, grouped by local hour',
      height: 200,
    };
  });

  readonly utilizationChart = computed(() => {
    const rows = this.overview().map((row) => ({
      name: row.name,
      utilization: row.utilization,
    }));
    return {
      definition: defineChart(
        {
          marks: [
            barX(rows, {
              y: 'name',
              x: 'utilization',
              key: 'name',
              fill: 'var(--chart-1)',
              radius: 3,
              maxThickness: 14,
            }),
          ],
          scales: {
            y: {
              scale: () => scaleBand<string>().paddingInner(0.35),
              axis: { line: false, ticks: { size: 0, padding: 8 } },
            },
            x: { scale: scaleLinear, grid: true, axis: false },
          },
          theme: HLM_CHART_THEME,
        },
        {
          focus: 'group-y',
          tooltip: hlmChartTooltip({
            content: (points) => ({
              title: String(points[0]?.yValue ?? ''),
              rows: points.map((point) => ({
                label: 'Used',
                value: `${point.xValue}%`,
                color: point.color,
              })),
            }),
          }),
        },
      ),
      ariaLabel: 'Subnet utilization',
      height: Math.max(180, rows.length * 32),
    };
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.dashboard();
      this.stats.set(data.stats);
      this.overview.set(data.subnet_overview ?? []);
      this.activity.set(bucketActivityByLocalHour(data.activity ?? []));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
