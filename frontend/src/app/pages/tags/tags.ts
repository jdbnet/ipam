import { Component, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { Api, errorMessage } from '../../core/api';
import type { Tag } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';

@Component({
  selector: 'app-tags',
  imports: [HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, HlmTableImports, Confirm],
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
