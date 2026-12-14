import { Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Tag } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { ColorSwatch, RowActions } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';

const tagColumns = createColumnHelper<DataTableFeatures, Tag>();

@Component({
  selector: 'app-tags',
  imports: [HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, Confirm, DataTable],
  templateUrl: './tags.html',
})
export class Tags {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly tags = signal<Tag[]>([]);
  readonly error = signal('');
  readonly dialogOpen = signal(false);
  readonly editing = signal<Tag | null>(null);
  readonly name = signal('');
  readonly color = signal('#1ebe8a');
  readonly description = signal('');
  readonly formError = signal('');
  readonly pendingDelete = signal<Tag | null>(null);

  readonly columns = computed(() => {
    this.session.permissions();
    return tagColumns.columns([
      tagColumns.accessor('name', { header: 'Name', sortFn: 'alphanumeric' }),
      tagColumns.accessor('color', {
        header: 'Color',
        enableSorting: false,
        cell: ({ getValue }) => flexRenderComponent(ColorSwatch, { inputs: { color: getValue() ?? '' } }),
      }),
      tagColumns.accessor('description', { header: 'Description', sortFn: 'text' }),
      tagColumns.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(RowActions, {
            inputs: {
              actions: [
                ...(this.session.can('edit_tag')
                  ? [{ label: 'Edit', run: () => this.openEdit(row.original) }]
                  : []),
                ...(this.session.can('delete_tag')
                  ? [{ label: 'Delete', variant: 'destructive' as const, run: () => this.pendingDelete.set(row.original) }]
                  : []),
              ],
            },
          }),
      }),
    ]);
  });

  constructor() {
    void this.load();
  }

  openCreate(): void {
    this.editing.set(null);
    this.name.set('');
    this.color.set('#1ebe8a');
    this.description.set('');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(tag: Tag): void {
    this.editing.set(tag);
    this.name.set(tag.name);
    this.color.set(tag.color || '#1ebe8a');
    this.description.set(tag.description || '');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim()) {
      this.formError.set('Name is required.');
      return;
    }
    const body = { name: this.name().trim(), color: this.color(), description: this.description() };
    try {
      const current = this.editing();
      if (current) await this.api.updateTag(current.id, body);
      else await this.api.createTag(body);
      this.dialogOpen.set(false);
      toast.success(current ? 'Tag updated' : 'Tag created');
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const tag = this.pendingDelete();
    if (!tag) return;
    try {
      await this.api.deleteTag(tag.id);
      toast.success('Tag deleted');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    try {
      this.tags.set(await this.api.tags());
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
