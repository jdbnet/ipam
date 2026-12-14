import { Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { CustomFieldDef } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { RowActions, TableText } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';

const fieldColumns = createColumnHelper<DataTableFeatures, CustomFieldDef>();

const FIELD_TYPES = ['text', 'textarea', 'number', 'select', 'checkbox', 'date'];

@Component({
  selector: 'app-custom-fields',
  imports: [
    HlmButtonImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSwitchImports,
    HlmTabsImports,
    DataTable,
    Confirm,
  ],
  templateUrl: './custom-fields.html',
})
export class CustomFields {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  readonly fieldTypes = FIELD_TYPES;

  readonly tab = signal<'device' | 'subnet'>('device');
  readonly fields = signal<CustomFieldDef[]>([]);
  readonly error = signal('');
  readonly dialogOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly name = signal('');
  readonly fieldKey = signal('');
  readonly fieldType = signal('text');
  readonly required = signal(false);
  readonly helpText = signal('');
  readonly pendingDelete = signal<CustomFieldDef | null>(null);

  readonly columns = computed(() => {
    this.session.permissions();
    this.fields();
    return fieldColumns.columns([
      fieldColumns.accessor('name', { header: 'Name', enableSorting: false }),
      fieldColumns.accessor('field_key', {
        header: 'Key',
        enableSorting: false,
        cell: ({ getValue }) => flexRenderComponent(TableText, { inputs: { text: getValue(), mono: true } }),
      }),
      fieldColumns.accessor('field_type', { header: 'Type', enableSorting: false }),
      fieldColumns.accessor((row) => (row.required ? 'Yes' : 'No'), {
        id: 'required',
        header: 'Required',
        enableSorting: false,
      }),
      fieldColumns.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) => {
          const index = this.fields().findIndex((field) => field.id === row.original.id);
          return flexRenderComponent(RowActions, {
            inputs: {
              actions: this.session.can('manage_custom_fields')
                ? [
                    { label: 'Up', variant: 'ghost' as const, run: () => void this.move(index, -1) },
                    { label: 'Down', variant: 'ghost' as const, run: () => void this.move(index, 1) },
                    { label: 'Edit', run: () => this.openEdit(row.original) },
                    { label: 'Delete', variant: 'destructive' as const, run: () => this.pendingDelete.set(row.original) },
                  ]
                : [],
            },
          });
        },
      }),
    ]);
  });

  constructor() {
    void this.load();
  }

  async changeTab(tab: string): Promise<void> {
    if (tab !== 'device' && tab !== 'subnet') return;
    this.tab.set(tab);
    await this.load();
  }

  openCreate(): void {
    this.editingId.set(null);
    this.name.set('');
    this.fieldKey.set('');
    this.fieldType.set('text');
    this.required.set(false);
    this.helpText.set('');
    this.dialogOpen.set(true);
  }

  openEdit(field: CustomFieldDef): void {
    this.editingId.set(field.id);
    this.name.set(field.name);
    this.fieldKey.set(field.field_key);
    this.fieldType.set(field.field_type);
    this.required.set(!!field.required);
    this.helpText.set(field.help_text || '');
    this.dialogOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    try {
      const id = this.editingId();
      if (id) {
        await this.api.updateCustomField(id, {
          name: this.name(),
          field_type: this.fieldType(),
          required: this.required(),
          help_text: this.helpText() || null,
        });
      } else {
        await this.api.createCustomField({
          entity_type: this.tab(),
          name: this.name(),
          field_key: this.fieldKey(),
          field_type: this.fieldType(),
          required: this.required(),
          help_text: this.helpText(),
        });
      }
      this.dialogOpen.set(false);
      toast.success('Field saved');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async move(index: number, direction: -1 | 1): Promise<void> {
    const next = this.fields().slice();
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    const orders: Record<number, number> = {};
    next.forEach((field, order) => {
      orders[field.id] = order;
    });
    await this.api.reorderCustomFields(this.tab(), orders);
    await this.load();
  }

  async confirmDelete(): Promise<void> {
    const field = this.pendingDelete();
    if (!field) return;
    await this.api.deleteCustomField(field.id);
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      this.fields.set(await this.api.customFields(this.tab()));
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
