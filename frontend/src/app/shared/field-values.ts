import { Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { Api, errorMessage } from '../core/api';
import type { CustomFieldDef } from '../core/models';

@Component({
  selector: 'app-field-values',
  imports: [
    FormsModule,
    HlmButtonImports,
    HlmCardImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmInputImports,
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
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');

  constructor() {
    effect(() => {
      const type = this.entityType();
      const id = this.entityId();
      if (!id) return;
      void this.load(type);
    });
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
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    const payload = { ...this.form() };
    try {
      if (this.entityType() === 'device') {
        await this.api.patchDeviceCustomFields(this.entityId(), payload);
      } else {
        await this.api.patchSubnetCustomFields(this.entityId(), payload);
      }
      this.message.set('Saved');
      this.saved.emit(payload);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  private async load(type: 'device' | 'subnet'): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const fields = await this.api.customFields(type);
      this.fields.set(fields);
      this.form.set(this.initialForm(fields));
    } catch (err) {
      this.error.set(errorMessage(err));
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
        next[field.field_key] =
          field.field_type === 'checkbox' ? field.default_value === 'true' : field.default_value;
      } else {
        next[field.field_key] = field.field_type === 'checkbox' ? false : '';
      }
    }
    return next;
  }
}
