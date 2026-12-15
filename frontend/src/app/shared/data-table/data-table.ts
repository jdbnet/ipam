import { Component, input } from '@angular/core';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { type ColumnDef, FlexRender, injectTable, type RowData } from '@tanstack/angular-table';
import { dataTableFeatures, type DataTableFeatures } from './features';

@Component({
  selector: 'app-data-table',
  imports: [FlexRender, HlmTableImports],
  templateUrl: './data-table.html',
})
export class DataTable<TData extends RowData> {
  readonly columns = input.required<ColumnDef<DataTableFeatures, TData, unknown>[]>();
  readonly data = input.required<TData[]>();
  readonly caption = input('');
  readonly label = input('');
  readonly framed = input(true);

  protected readonly table = injectTable(() => ({
    features: dataTableFeatures,
    columns: this.columns(),
    data: this.data(),
  }));
}
