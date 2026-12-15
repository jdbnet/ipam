import { CdkDrag, CdkDragHandle, CdkDragPlaceholder, CdkDropList, type CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucideArrowUp, lucideGripVertical, lucideLayoutList, lucidePencil, lucidePlus, lucideTrash2 } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDatePickerImports } from '@spartan-ng/helm/date-picker';
import { formatDay, fromIsoDate, toIsoDate } from '../../core/datetime';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { Api, errorMessage } from '../../core/api';
import type { CustomFieldDef } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { Count, Empty, RowMenu, type RowAction } from '../../shared/kit';
import { FieldName, FieldRequired, FieldText, FieldType } from './cells';

type Entity = 'device' | 'subnet';


export const FIELD_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'select', label: 'Choice list' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'date', label: 'Date' },
];

export function typeLabel(type: string): string {
  return FIELD_TYPES.find((item) => item.value === type)?.label ?? type;
}

@Component({
  selector: 'app-custom-fields',
  imports: [
    HlmDatePickerImports,
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmSwitchImports,
    HlmTabsImports,
    HlmTextareaImports,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
    CdkDragPlaceholder,
    HlmTableImports,
    Empty,
    RowMenu,
    FieldName,
    FieldType,
    FieldRequired,
    FieldText,
    Confirm,
    Count,
  ],
  providers: [provideIcons({ lucideGripVertical, lucidePlus, lucideLayoutList, lucidePencil, lucideArrowUp, lucideArrowDown, lucideTrash2 })],
  templateUrl: './custom-fields.html',
})
export class CustomFields {
  readonly session = inject(Session);
  readonly formatDay = formatDay;
  readonly fromIsoDate = fromIsoDate;
  readonly toIsoDate = toIsoDate;
  private readonly api = inject(Api);
  readonly fieldTypes = FIELD_TYPES;
  readonly typeToString = (value: string) => typeLabel(value);

  readonly tab = signal<Entity>('device');
  readonly all = signal<Record<Entity, CustomFieldDef[]>>({ device: [], subnet: [] });
  readonly fields = computed(() => this.all()[this.tab()]);
  readonly loading = signal(true);
  readonly dialogOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly name = signal('');
  readonly fieldKey = signal('');
  readonly keyTouched = signal(false);
  readonly fieldType = signal('text');
  readonly required = signal(false);
  readonly helpText = signal('');
  readonly defaultValue = signal('');
  readonly options = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingDelete = signal<CustomFieldDef | null>(null);

  readonly canManage = computed(() => this.session.can('manage_custom_fields'));

  readonly typeLabel = typeLabel;

  /** Row menu: edit, keyboard-friendly moves (drag has no keyboard support), delete last. */
  actionsFor(field: CustomFieldDef, index: number): RowAction[] {
    if (!this.canManage()) return [];
    const last = this.fields().length - 1;
    return [
      { label: 'Edit', icon: 'lucidePencil', run: () => this.openEdit(field) },
      { label: 'Move up', icon: 'lucideArrowUp', disabled: index === 0, run: () => void this.reorder(index, index - 1) },
      { label: 'Move down', icon: 'lucideArrowDown', disabled: index === last, run: () => void this.reorder(index, index + 1) },
      { label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingDelete.set(field) },
    ];
  }

  private cellWidths: number[] = [];

  /** Table cells lose their column widths once the row is lifted out of the table, so remember them first. */
  measure(row: HTMLElement): void {
    this.cellWidths = [...row.children].map((cell) => cell.getBoundingClientRect().width);
  }

  sizePreview(): void {
    const preview = document.querySelector<HTMLElement>('.field-drag-preview');
    if (!preview) return;
    [...preview.children].forEach((cell, i) => {
      const width = this.cellWidths[i];
      if (width) (cell as HTMLElement).style.width = `${width}px`;
    });
  }

  dropped(event: CdkDragDrop<CustomFieldDef[]>): void {
    if (event.previousIndex !== event.currentIndex) void this.reorder(event.previousIndex, event.currentIndex);
  }

  constructor() {
    void this.load();
  }

  changeTab(tab: string): void {
    if (tab === 'device' || tab === 'subnet') this.tab.set(tab);
  }

  setName(value: string): void {
    this.name.set(value);
    if (!this.editingId() && !this.keyTouched()) {
      this.fieldKey.set(value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
    }
  }

  openCreate(): void {
    this.editingId.set(null);
    this.name.set('');
    this.fieldKey.set('');
    this.keyTouched.set(false);
    this.fieldType.set('text');
    this.required.set(false);
    this.helpText.set('');
    this.defaultValue.set('');
    this.options.set('');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(field: CustomFieldDef): void {
    this.editingId.set(field.id);
    this.name.set(field.name);
    this.fieldKey.set(field.field_key);
    this.fieldType.set(field.field_type);
    this.required.set(!!field.required);
    this.helpText.set(field.help_text || '');
    this.defaultValue.set(field.default_value || '');
    this.options.set((field.validation_rules?.select_options ?? []).join('\n'));
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim()) {
      this.formError.set('Name is required.');
      return;
    }
    if (!this.editingId() && !/^[a-z0-9_]+$/.test(this.fieldKey())) {
      this.formError.set('Key may only use lowercase letters, numbers and underscores.');
      return;
    }
    const options = this.options()
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (this.fieldType() === 'select' && !options.length) {
      this.formError.set('Add at least one option, one per line.');
      return;
    }
    const shared = {
      name: this.name().trim(),
      field_type: this.fieldType(),
      required: this.required(),
      help_text: this.helpText() || null,
      default_value: this.defaultValue() || null,
      validation_rules: this.fieldType() === 'select' ? { select_options: options } : null,
    };
    this.saving.set(true);
    this.formError.set('');
    try {
      const id = this.editingId();
      if (id) await this.api.updateCustomField(id, shared);
      else await this.api.createCustomField({ ...shared, entity_type: this.tab(), field_key: this.fieldKey() });
      this.dialogOpen.set(false);
      toast.success(id ? 'Field updated' : 'Field added');
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  /** Moves a field, shows the new order straight away, then saves it; puts it back if the save fails. */
  async reorder(from: number, to: number): Promise<void> {
    const entity = this.tab();
    const before = this.all();
    const next = before[entity].slice();
    if (to < 0 || to >= next.length || from === to) return;
    moveItemInArray(next, from, to);
    this.all.set({ ...before, [entity]: next });
    const orders: Record<number, number> = {};
    next.forEach((field, order) => (orders[field.id] = order));
    try {
      await this.api.reorderCustomFields(entity, orders);
    } catch (err) {
      this.all.set(before);
      toast.error(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const field = this.pendingDelete();
    if (!field) return;
    try {
      await this.api.deleteCustomField(field.id);
      toast.success(`${field.name} deleted`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  private async load(): Promise<void> {
    try {
      const [device, subnet] = await Promise.all([this.api.customFields('device'), this.api.customFields('subnet')]);
      this.all.set({ device, subnet });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
