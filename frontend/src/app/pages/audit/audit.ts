import { Component, computed, inject, signal } from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { createColumnHelper } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { formatLocalTime } from '../../core/datetime';
import type { AuditEntry } from '../../core/models';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';

const auditColumns = createColumnHelper<DataTableFeatures, AuditEntry>();

@Component({
  selector: 'app-audit',
  imports: [HlmButtonImports, HlmFieldImports, HlmInputImports, DataTable],
  templateUrl: './audit.html',
})
export class Audit {
  private readonly api = inject(Api);
  readonly pageSize = 50;

  readonly items = signal<AuditEntry[]>([]);
  readonly total = signal(0);
  readonly offset = signal(0);
  readonly actions = signal<string[]>([]);
  readonly user = signal('');
  readonly action = signal('');
  readonly from = signal('');
  readonly to = signal('');
  readonly error = signal('');

  readonly columns = computed(() =>
    auditColumns.columns([
      auditColumns.accessor('timestamp', {
        header: 'When',
        sortFn: 'alphanumeric',
        cell: ({ row }) => formatLocalTime(row.original.timestamp),
      }),
      auditColumns.accessor('user_name', { header: 'User', sortFn: 'alphanumeric' }),
      auditColumns.accessor('action', { header: 'Action', sortFn: 'alphanumeric' }),
      auditColumns.accessor('details', { header: 'Details', sortFn: 'text' }),
    ]),
  );

  constructor() {
    void this.boot();
  }

  exportUrl(): string {
    return this.api.auditExportUrl({
      user: this.user(),
      action: this.action(),
      from: this.from(),
      to: this.to(),
    });
  }

  async apply(event: Event): Promise<void> {
    event.preventDefault();
    this.offset.set(0);
    await this.load();
  }

  async clear(): Promise<void> {
    this.user.set('');
    this.action.set('');
    this.from.set('');
    this.to.set('');
    this.offset.set(0);
    await this.load();
  }

  async page(direction: -1 | 1): Promise<void> {
    const next = this.offset() + direction * this.pageSize;
    if (next < 0 || next >= this.total()) return;
    this.offset.set(next);
    await this.load();
  }

  private async boot(): Promise<void> {
    try {
      this.actions.set(await this.api.auditActions());
    } catch {
      this.actions.set([]);
    }
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.audit({
        limit: this.pageSize,
        offset: this.offset(),
        user: this.user(),
        action: this.action(),
        from: this.from(),
        to: this.to(),
      });
      this.items.set(data.items ?? []);
      this.total.set(data.total ?? 0);
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
