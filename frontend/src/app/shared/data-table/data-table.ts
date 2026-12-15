import { Component, computed, effect, input, signal, untracked } from '@angular/core';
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

  protected readonly sorting = signal<SortingState>([]);
  protected readonly pagination = signal<PaginationState>({ pageIndex: 0, pageSize: 10 });
  protected readonly paged = computed(() => this.pageSize() > 0);

  protected readonly table = injectTable(() => ({
    features: dataTableFeatures,
    columns: this.columns(),
    data: this.data(),
    state: {
      sorting: this.sorting(),
      pagination: this.paged() ? this.pagination() : { pageIndex: 0, pageSize: Math.max(1, this.data().length) },
    },
    onSortingChange: (updater) =>
      updater instanceof Function ? this.sorting.update(updater) : this.sorting.set(updater),
    onPaginationChange: (updater) =>
      updater instanceof Function ? this.pagination.update(updater) : this.pagination.set(updater),
  }));

  constructor() {
    effect(() => {
      const size = this.pageSize();
      untracked(() => this.pagination.update((state) => ({ ...state, pageSize: size || state.pageSize })));
    });
    // Back to the first page when the set of rows changes (a filter, a tab, a reload).
    effect(() => {
      this.data();
      untracked(() => this.pagination.update((state) => ({ ...state, pageIndex: 0 })));
    });
  }

  protected setPage(index: number): void {
    this.pagination.update((state) => ({ ...state, pageIndex: index }));
  }

  protected setPageSize(size: number): void {
    this.pagination.set({ pageIndex: 0, pageSize: size });
  }

  protected metaClass(meta: unknown): string {
    return (meta as ColumnMeta | undefined)?.className ?? '';
  }
}
