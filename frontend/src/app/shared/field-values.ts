import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDatePickerImports } from '@spartan-ng/helm/date-picker';
import { formatDay, fromIsoDate, toIsoDate } from '../core/datetime';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { Api, errorMessage } from '../core/api';
import type { CustomFieldDef } from '../core/models';

/** The custom field values on a device or subnet, as a card with one Save action. */
@Component({
  selector: 'app-field-values',
  imports: [
    HlmDatePickerImports,
    HlmButtonImports,
    HlmCardImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmTextareaImports,
  ],
  templateUrl: './field-values.html',
})
export class FieldValues {
  private readonly api = inject(Api);

  readonly entityType = input.required<'device' | 'subnet'>();
  readonly entityId = input.required<number>();
  readonly values = input<Record<string, unknown>>({});
  readonly canEdit = input(false);
  readonly saved = output<Record<string, unknown>>();

  readonly fields = signal<CustomFieldDef[]>([]);
  readonly form = signal<Record<string, unknown>>({});
  private readonly initial = signal<Record<string, unknown>>({});
  readonly loading = signal(true);
  readonly saving = signal(false);

  readonly dirty = computed(() => JSON.stringify(this.form()) !== JSON.stringify(this.initial()));

  constructor() {
    effect(() => {
      const type = this.entityType();
      const id = this.entityId();
      if (!id) return;
      untracked(() => void this.load(type));
    });
  }

  readonly formatDay = formatDay;
  readonly toIsoDate = toIsoDate;

  dateValue(key: string): Date | undefined {
    return fromIsoDate(this.form()[key]);
  }

  textValue(key: string): string {
    const value = this.form()[key];
    return value == null ? '' : String(value);
  }

  checkedValue(key: string): boolean {
    return this.form()[key] === true || this.form()[key] === 'true';
  }

  setValue(key: string, value: unknown): void {
    this.form.update((current) => ({ ...current, [key]: value }));
  }

  async save(): Promise<void> {
    if (!this.canEdit()) return;
    const missing = this.fields().find((field) => field.required && field.field_type !== 'checkbox' && !this.textValue(field.field_key).trim());
    if (missing) {
      toast.error(`${missing.name} is required`);
      return;
    }
    this.saving.set(true);
    const payload = { ...this.form() };
    try {
      if (this.entityType() === 'device') await this.api.patchDeviceCustomFields(this.entityId(), payload);
      else await this.api.patchSubnetCustomFields(this.entityId(), payload);
      this.initial.set(payload);
      toast.success('Custom fields saved');
      this.saved.emit(payload);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  private async load(type: 'device' | 'subnet'): Promise<void> {
    this.loading.set(true);
    try {
      const fields = await this.api.customFields(type);
      const form = this.initialForm(fields);
      this.fields.set(fields);
      this.form.set(form);
      this.initial.set(form);
    } catch {
      // No permission to read field definitions, or none defined: the card simply doesn't show.
      this.fields.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  private initialForm(fields: CustomFieldDef[]): Record<string, unknown> {
    const next: Record<string, unknown> = {};
    for (const field of fields) {
      const existing = this.values()?.[field.field_key];
      if (existing !== undefined && existing !== null) {
        next[field.field_key] = existing;
      } else if (field.default_value) {
        next[field.field_key] = field.field_type === 'checkbox' ? field.default_value === 'true' : field.default_value;
      } else {
        next[field.field_key] = field.field_type === 'checkbox' ? false : '';
      }
    }
    return next;
  }
}
