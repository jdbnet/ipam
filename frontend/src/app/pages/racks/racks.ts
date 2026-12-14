import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { Api, errorMessage } from '../../core/api';
import type { Rack } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';

@Component({
  selector: 'app-racks',
  imports: [
    RouterLink,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmProgressImports,
    Confirm,
  ],
  templateUrl: './racks.html',
})
export class Racks {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly racks = signal<Rack[]>([]);
  readonly dialogOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly name = signal('');
  readonly site = signal('');
  readonly height = signal('42');
  readonly formError = signal('');
  readonly pendingDelete = signal<Rack | null>(null);

  constructor() {
    void this.load();
  }

  openCreate(): void {
    this.editingId.set(null);
    this.name.set('');
    this.site.set('');
    this.height.set('42');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(rack: Rack): void {
    this.editingId.set(rack.id);
    this.name.set(rack.name);
    this.site.set(rack.site);
    this.height.set(String(rack.height_u));
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const height = Number(this.height());
    if (!this.name().trim() || !this.site().trim() || !Number.isFinite(height) || height < 1) {
      this.formError.set('Name, site, and a height of at least 1U are required.');
      return;
    }
    const body = { name: this.name().trim(), site: this.site().trim(), height_u: height };
    try {
      const id = this.editingId();
      if (id) await this.api.updateRack(id, body);
      else await this.api.createRack(body);
      this.dialogOpen.set(false);
      toast.success(id ? 'Rack updated' : 'Rack created');
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const rack = this.pendingDelete();
    if (!rack) return;
    try {
      await this.api.deleteRack(rack.id);
      toast.success('Rack deleted');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      this.racks.set(await this.api.racks());
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
