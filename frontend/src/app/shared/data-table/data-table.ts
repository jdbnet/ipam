import { Component, computed, effect, input, model, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucideArrowUp, lucideChevronsUpDown } from '@ng-icons/lucide';
import { HlmTableImports } from '@spartan-ng/helm/table';
import {
  type ColumnDef,
  FlexRender,
  injectTable,
  type PaginationState,
  type RowData,
  type SortingState,
} from '@tanstack/angular-table';
import { Empty, Pager } from '../kit';
import { dataTableFeatures, type DataTableFeatures } from './features';

/** Column meta the table understands: `className` goes on both the header and the cells of that column. */
export interface ColumnMeta {
  className?: string;
}

/**
 * shadcn's data-table: a bordered table with a muted header, sortable column headers, an empty state and the
 * rows-per-page pager underneath. Filtering happens outside (pass the filtered rows in); sorting and paging here.
 */
@Component({
  selector: 'app-data-table',
  imports: [FlexRender, NgIcon, HlmTableImports, Empty, Pager],
  providers: [provideIcons({ lucideArrowUp, lucideArrowDown, lucideChevronsUpDown })],
  host: { class: 'flex flex-col gap-3' },
  templateUrl: './data-table.html',
})
export class DataTable<TData extends RowData> {
  readonly columns = input.required<ColumnDef<DataTableFeatures, TData, unknown>[]>();
  readonly data = input.required<TData[]>();
  readonly label = input('');
  /** 0 turns paging off and shows every row. */
  readonly pageSize = input(10);
  readonly one = input('row');
  readonly many = input('');
  readonly selected = input(0);
  readonly loading = input(false);
  readonly emptyIcon = input('lucideInbox');
  readonly emptyTitle = input('No results');
  readonly emptyText = input('');

  /** Changes when the search, tab or filter does: the table goes back to page 1. Reloads and edits keep the page. */
  readonly resetKey = input<unknown>('');
  /** 1-based, so pages can keep it in the URL. */
  readonly page = model(1);
  /** Sorted column id, prefixed with "-" when descending. */
  readonly sort = model('');

  /** Rows per page as chosen by the user, remembered per kind of row. */
  private readonly chosenSize = signal(0);
  protected readonly paged = computed(() => this.pageSize() > 0);

  private readonly sorting = computed<SortingState>(() => {
    const sort = this.sort();
    return sort ? [{ id: sort.replace(/^-/, ''), desc: sort.startsWith('-') }] : [];
  });

  protected readonly pagination = computed<PaginationState>(() => {
    if (!this.paged()) return { pageIndex: 0, pageSize: Math.max(1, this.data().length) };
    const pageSize = this.chosenSize() || this.pageSize();
    const last = Math.max(0, Math.ceil(this.data().length / pageSize) - 1);
    return { pageIndex: Math.min(Math.max(0, this.page() - 1), last), pageSize };
  });

  protected readonly table = injectTable(() => ({
    features: dataTableFeatures,
    columns: this.columns(),
    data: this.data(),
    // The page is ours: TanStack would otherwise send every reload back to the start.
    autoResetPageIndex: false,
    state: { sorting: this.sorting(), pagination: this.pagination() },
    onSortingChange: (updater) => {
      const next = updater instanceof Function ? updater(this.sorting()) : updater;
      this.sort.set(next.length ? `${next[0].desc ? '-' : ''}${next[0].id}` : '');
    },
    onPaginationChange: (updater) => {
      const next = updater instanceof Function ? updater(this.pagination()) : updater;
      this.page.set(next.pageIndex + 1);
    },
  }));

  constructor() {
    effect(() => {
      const key = this.one();
      untracked(() => this.chosenSize.set(storedPageSize(key)));
    });
    let previous: { key: unknown } | null = null;
    effect(() => {
      const key = this.resetKey();
      untracked(() => {
        if (previous && previous.key !== key) this.page.set(1);
        previous = { key };
      });
    });
  }

  protected setPage(index: number): void {
    this.page.set(index + 1);
  }

  protected setPageSize(size: number): void {
    this.chosenSize.set(size);
    this.page.set(1);
    try {
      localStorage.setItem(`ipam.pageSize.${this.one()}`, String(size));
    } catch {
      // Storage can be blocked; the choice then lasts for this page only.
    }
  }

  protected metaClass(meta: unknown): string {
    return (meta as ColumnMeta | undefined)?.className ?? '';
  }
}

function storedPageSize(key: string): number {
  try {
    const size = Number(localStorage.getItem(`ipam.pageSize.${key}`));
    return [10, 20, 50, 100].includes(size) ? size : 0;
  } catch {
    return 0;
  }
}
