// Small presentational pieces shared by every page: stat cards (shadcn dashboard-01 section cards), trend badges,
// sparklines, usage meters, empty states, row action menus, search boxes, tag chips and the table pager.
import { Component, computed, input, model, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronLeft,
  lucideChevronRight,
  lucideChevronsLeft,
  lucideChevronsRight,
  lucideEllipsis,
  lucideInbox,
  lucideMinus,
  lucideSearch,
  lucideTrendingDown,
  lucideTrendingUp,
  lucideX,
} from '@ng-icons/lucide';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HLM_CHART_THEME, HlmChartImports, hlmChartTooltip } from '@spartan-ng/helm/chart';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { areaY, d3Curve, defineChart, lineY } from '@tanstack/charts';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { curveMonotoneX } from 'd3-shape';

/** Monotone keeps the curve smooth without dipping below zero between counts. */
export const SMOOTH = d3Curve(curveMonotoneX);

/** Usage at or above this is shown amber, and at or above ALERT red (the backend alerts at 90%). */
export const WARN_AT = 75;
export const ALERT_AT = 90;

export function usageTone(percent: number): 'ok' | 'warn' | 'alert' {
  return percent >= ALERT_AT ? 'alert' : percent >= WARN_AT ? 'warn' : 'ok';
}

export function initials(name: string | undefined | null): string {
  const text = (name ?? '').trim() || '?';
  const parts = text.split(/[\s@._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : text.slice(0, 2)).toUpperCase();
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------------------------------------------

/** A section card from shadcn's dashboard-01: label, big number, a corner badge, a visual row, a two-line footer. */
@Component({
  selector: 'app-stat-card',
  imports: [NgIcon, HlmCardImports],
  host: { class: 'block' },
  template: `
    <section hlmCard class="@container/card h-full gap-4">
      <div hlmCardHeader>
        <p hlmCardDescription class="flex min-w-0 items-center gap-1.5">
          @if (icon()) {
            <ng-icon [name]="icon()" class="shrink-0 text-sm" aria-hidden="true" />
          }
          <span class="truncate">{{ label() }}</span>
        </p>
        <p hlmCardTitle class="min-w-0 truncate text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {{ value() }}@if (suffix()) {<span class="text-muted-foreground ms-0.5 text-lg font-medium">{{ suffix() }}</span>}
        </p>
        <div hlmCardAction><ng-content select="[badge]" /></div>
      </div>
      <div hlmCardContent class="flex h-10 items-end empty:hidden"><ng-content select="[visual]" /></div>
      <div hlmCardFooter class="mt-auto flex-col items-start gap-1 text-sm">
        <p class="line-clamp-1 font-medium">{{ headline() }}</p>
        <p class="text-muted-foreground line-clamp-1">{{ detail() }}</p>
      </div>
    </section>
  `,
})
export class StatCard {
  readonly label = input.required<string>();
  readonly value = input.required<string | number>();
  readonly suffix = input('');
  readonly icon = input('');
  readonly headline = input('');
  readonly detail = input('');
}

/** Change against the previous period, with an arrow. Amber when a count of bad things goes up. */
@Component({
  selector: 'app-trend',
  imports: [NgIcon, HlmBadgeImports],
  providers: [provideIcons({ lucideTrendingUp, lucideTrendingDown, lucideMinus })],
  template: `
    <span hlmBadge variant="outline" class="gap-1 tabular-nums" [attr.aria-label]="text() + ' against ' + versus()">
      <ng-icon
        aria-hidden="true"
        [name]="change() > 0 ? 'lucideTrendingUp' : change() < 0 ? 'lucideTrendingDown' : 'lucideMinus'"
        [class]="change() > 0 && upIsBad() ? 'text-warning' : ''"
      />
      {{ text() }}
    </span>
  `,
})
export class Trend {
  readonly now = input.required<number>();
  readonly before = input.required<number>();
  readonly versus = input('the previous period');
  readonly upIsBad = input(false);
  readonly change = computed(() => this.now() - this.before());
  readonly text = computed(() => {
    const before = this.before();
    const diff = this.change();
    if (!diff) return 'Same';
    if (!before) return 'New';
    return `${diff > 0 ? '+' : ''}${Math.round((diff / before) * 100)}%`;
  });
}

/** A small status badge: a dot plus text, tinted by tone. */
@Component({
  selector: 'app-status',
  imports: [HlmBadgeImports],
  template: `
    <span hlmBadge variant="outline" class="gap-1.5">
      <span class="size-1.5 rounded-full" [class]="dot()" aria-hidden="true"></span>
      <ng-content />
    </span>
  `,
})
export class Status {
  readonly tone = input<'ok' | 'warn' | 'alert' | 'idle'>('ok');
  readonly dot = computed(
    () => ({ ok: 'bg-success', warn: 'bg-warning', alert: 'bg-destructive', idle: 'bg-subtle' })[this.tone()],
  );
}

/** A chrome-free line-and-area chart (Spartan chart on TanStack Charts), one point per bucket, oldest first. */
@Component({
  selector: 'app-sparkline',
  imports: [HlmChartImports],
  host: { class: 'block w-full' },
  template: `<tanstack-chart hlmChart [options]="options()" />`,
})
export class Sparkline {
  readonly values = input.required<number[]>();
  readonly labels = input.required<string[]>();
  /** A chart token: var(--chart-1) sky, var(--chart-3) amber, var(--chart-4) red. */
  readonly color = input('var(--chart-1)');
  readonly unit = input('events');
  readonly height = input(40);
  readonly ariaLabel = input('');

  readonly options = computed(() => {
    const labels = this.labels();
    const rows = this.values().map((count, i) => ({ time: labels[i] ?? String(i), count }));
    const max = Math.max(1, ...this.values());
    const unit = this.unit();
    const color = this.color();
    return {
      definition: defineChart(
        {
          marks: [
            areaY(rows, { x: 'time', y: 'count', fill: `color-mix(in oklch, ${color} 16%, transparent)`, curve: SMOOTH }),
            lineY(rows, { x: 'time', y: 'count', stroke: color, strokeWidth: 2, curve: SMOOTH }),
          ],
          scales: {
            x: { scale: () => scalePoint<string>().domain(labels).padding(0), axis: false },
            y: { scale: () => scaleLinear().domain([0, max * 1.08]), axis: false },
          },
          margin: 2,
          theme: HLM_CHART_THEME,
        },
        {
          focus: 'group-x',
          tooltip: hlmChartTooltip({
            content: (points) => ({
              title: String(points[0]?.xValue ?? ''),
              rows: points.slice(0, 1).map((point) => ({ label: unit, value: String(point.yValue), color })),
            }),
          }),
        },
      ),
      height: this.height(),
      ariaLabel: this.ariaLabel() || `${unit} over time`,
    };
  });
}

/** A thin usage bar: green while healthy, amber from 75%, red from 90%. */
@Component({
  selector: 'app-meter',
  host: { class: 'flex items-center gap-2' },
  template: `
    <span
      class="bg-muted relative h-1.5 min-w-12 flex-1 overflow-hidden rounded-full"
      role="meter"
      aria-valuemin="0"
      aria-valuemax="100"
      [attr.aria-valuenow]="clamped()"
      [attr.aria-label]="label()"
    >
      <span class="absolute inset-y-0 left-0 rounded-full" [class]="fill()" [style.width.%]="clamped()"></span>
    </span>
    @if (showValue()) {
      <span class="text-muted-foreground w-12 text-end text-xs tabular-nums">{{ display() }}%</span>
    }
  `,
})
export class Meter {
  readonly value = input.required<number>();
  readonly label = input('Usage');
  readonly showValue = input(true);
  readonly clamped = computed(() => Math.max(0, Math.min(100, this.value() || 0)));
  readonly display = computed(() => Math.round(this.clamped() * 10) / 10);
  readonly fill = computed(
    () => ({ ok: 'bg-success', warn: 'bg-warning', alert: 'bg-destructive' })[usageTone(this.clamped())],
  );
}

/** Empty state for tables and cards (Spartan empty). */
@Component({
  selector: 'app-empty',
  imports: [NgIcon, HlmEmptyImports],
  providers: [provideIcons({ lucideInbox })],
  template: `
    <div hlmEmpty class="p-8">
      <div hlmEmptyHeader>
        <div hlmEmptyMedia variant="icon"><ng-icon [name]="icon()" aria-hidden="true" /></div>
        <div hlmEmptyTitle>{{ title() }}</div>
        @if (text()) {
          <p hlmEmptyDescription>{{ text() }}</p>
        }
      </div>
      <div hlmEmptyContent class="empty:hidden"><ng-content /></div>
    </div>
  `,
})
export class Empty {
  readonly icon = input('lucideInbox');
  readonly title = input('Nothing here yet');
  readonly text = input('');
}

export interface RowAction {
  label: string;
  icon?: string;
  /** Destructive actions are listed last, after a separator. */
  destructive?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The "…" row menu from shadcn's data-table: icon-sm ghost trigger, items aligned to the end. */
@Component({
  selector: 'app-row-menu',
  imports: [NgIcon, HlmButtonImports, HlmDropdownMenuImports],
  providers: [provideIcons({ lucideEllipsis })],
  host: { class: 'flex justify-end', '(click)': '$event.stopPropagation()' },
  template: `
    @if (actions().length) {
      <button
        hlmBtn
        variant="ghost"
        size="icon-sm"
        type="button"
        class="text-muted-foreground data-[state=open]:bg-muted"
        [hlmDropdownMenuTrigger]="menu"
        align="end"
        [attr.aria-label]="'Actions for ' + label()"
      >
        <ng-icon name="lucideEllipsis" />
      </button>
      <ng-template #menu>
        <hlm-dropdown-menu class="min-w-44">
          @for (action of safe(); track action.label) {
            <button hlmDropdownMenuItem type="button" [disabled]="!!action.disabled" (triggered)="action.run()">
              @if (action.icon) {
                <ng-icon [name]="action.icon" aria-hidden="true" />
              }
              {{ action.label }}
            </button>
          }
          @if (safe().length && danger().length) {
            <hlm-dropdown-menu-separator />
          }
          @for (action of danger(); track action.label) {
            <button hlmDropdownMenuItem variant="destructive" type="button" (triggered)="action.run()">
              @if (action.icon) {
                <ng-icon [name]="action.icon" aria-hidden="true" />
              }
              {{ action.label }}
            </button>
          }
        </hlm-dropdown-menu>
      </ng-template>
    }
  `,
})
export class RowMenu {
  readonly actions = input.required<RowAction[]>();
  readonly label = input('row');
  readonly safe = computed(() => this.actions().filter((action) => !action.destructive));
  readonly danger = computed(() => this.actions().filter((action) => action.destructive));
}

/** A search box with a leading icon and a clear button (Spartan input group). */
@Component({
  selector: 'app-search',
  imports: [NgIcon, HlmInputGroupImports],
  providers: [provideIcons({ lucideSearch, lucideX })],
  host: { class: 'block w-full shrink-0 sm:w-64' },
  template: `
    <div hlmInputGroup class="h-8">
      <div hlmInputGroupAddon><ng-icon name="lucideSearch" aria-hidden="true" /></div>
      <input
        hlmInputGroupInput
        type="search"
        [placeholder]="placeholder()"
        [attr.aria-label]="placeholder()"
        [value]="value()"
        (input)="value.set($any($event.target).value)"
      />
      @if (value()) {
        <div hlmInputGroupAddon align="inline-end">
          <button hlmInputGroupButton size="icon-xs" type="button" aria-label="Clear search" (click)="value.set('')">
            <ng-icon name="lucideX" />
          </button>
        </div>
      }
    </div>
  `,
})
export class Search {
  readonly value = model('');
  readonly placeholder = input('Search');
}

/** A tag: a coloured dot plus the name. The colour is the user's own tag colour, so it lives in a dot only. */
@Component({
  selector: 'app-tag-chip',
  imports: [NgIcon, HlmBadgeImports],
  providers: [provideIcons({ lucideX })],
  template: `
    <span hlmBadge variant="outline" class="gap-1.5 font-normal">
      <span class="size-2 shrink-0 rounded-full" [style.background]="color() || 'var(--subtle-foreground)'" aria-hidden="true"></span>
      {{ name() }}
      @if (removable()) {
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground -me-1 ms-0.5 grid size-4 place-items-center rounded-sm"
          [attr.aria-label]="'Remove tag ' + name()"
          (click)="remove.emit()"
        >
          <ng-icon name="lucideX" class="text-xs" />
        </button>
      }
    </span>
  `,
})
export class TagChip {
  readonly name = input.required<string>();
  readonly color = input<string | undefined>('');
  readonly removable = input(false);
  readonly remove = output<void>();
}

/** A link styled for table cells. */
@Component({
  selector: 'app-cell-link',
  imports: [RouterLink],
  template: `
    <a [routerLink]="link()" class="hover:text-primary font-medium underline-offset-4 hover:underline" [class.font-mono]="mono()">{{ label() }}</a>
    @if (hint()) {
      <span class="text-subtle block max-w-72 truncate text-xs">{{ hint() }}</span>
    }
  `,
})
export class CellLink {
  readonly link = input.required<string | readonly unknown[]>();
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly mono = input(false);
}

/** The table footer from shadcn's data-table block: count, rows per page, page x of y, and paging buttons. */
@Component({
  selector: 'app-pager',
  imports: [NgIcon, HlmButtonImports, HlmSelectImports],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucideChevronsLeft, lucideChevronsRight })],
  host: { class: 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-1' },
  template: `
    <span class="text-muted-foreground flex-1 text-sm">{{ summary() }}</span>
    <div class="flex items-center gap-6">
      <div class="hidden items-center gap-2 sm:flex">
        <span class="text-sm font-medium" id="rows-per-page">Rows per page</span>
        <hlm-select [value]="pageSize()" (valueChange)="$event && pageSizeChange.emit(+$event)" [itemToString]="toText">
          <hlm-select-trigger size="sm" class="w-20" aria-labelledby="rows-per-page"><hlm-select-value /></hlm-select-trigger>
          <hlm-select-content *hlmSelectPortal>
            <hlm-select-group>
              @for (size of sizes; track size) {
                <hlm-select-item [value]="size">{{ size }}</hlm-select-item>
              }
            </hlm-select-group>
          </hlm-select-content>
        </hlm-select>
      </div>
      <span class="text-sm font-medium tabular-nums">Page {{ pageIndex() + 1 }} of {{ pages() }}</span>
      <div class="flex items-center gap-2">
        <button hlmBtn variant="outline" size="icon-sm" class="hidden lg:inline-flex" type="button" [disabled]="pageIndex() === 0" (click)="pageChange.emit(0)" aria-label="First page">
          <ng-icon name="lucideChevronsLeft" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" type="button" [disabled]="pageIndex() === 0" (click)="pageChange.emit(pageIndex() - 1)" aria-label="Previous page">
          <ng-icon name="lucideChevronLeft" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" type="button" [disabled]="pageIndex() >= pages() - 1" (click)="pageChange.emit(pageIndex() + 1)" aria-label="Next page">
          <ng-icon name="lucideChevronRight" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" class="hidden lg:inline-flex" type="button" [disabled]="pageIndex() >= pages() - 1" (click)="pageChange.emit(pages() - 1)" aria-label="Last page">
          <ng-icon name="lucideChevronsRight" />
        </button>
      </div>
    </div>
  `,
})
export class Pager {
  readonly total = input.required<number>();
  readonly pageIndex = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly one = input('row');
  readonly many = input('');
  readonly selected = input(0);
  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();
  readonly sizes = [10, 20, 50, 100];
  readonly toText = (value: number) => String(value);
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize())));
  readonly summary = computed(() => {
    const count = plural(this.total(), this.one(), this.many() || `${this.one()}s`);
    return this.selected() ? `${this.selected()} of ${count} selected` : count;
  });
}

/** Counts in tab triggers. */
@Component({
  selector: 'app-count',
  imports: [HlmBadgeImports],
  template: `<span hlmBadge variant="secondary" class="ms-1 h-5 min-w-5 rounded-full px-1.5 tabular-nums">{{ value() }}</span>`,
})
export class Count {
  readonly value = input.required<number>();
}

/** Buckets timestamps (ms) into equal windows ending at `end`, oldest first. */
export function buckets(times: number[], count: number, size: number, end: number): number[] {
  const out = new Array<number>(count).fill(0);
  for (const time of times) {
    const index = count - 1 - Math.floor((end - time) / size);
    if (index >= 0 && index < count) out[index] += 1;
  }
  return out;
}

export function bucketLabels(count: number, size: number, end: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    new Date(end - (count - i) * size).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  );
}
