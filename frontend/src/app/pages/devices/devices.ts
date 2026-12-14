import { Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Device, Subnet, Tag } from '../../core/models';
import { Session } from '../../core/session';
import { TableBadges, TableCheck, TableLink, TableText } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';

const deviceColumns = createColumnHelper<DataTableFeatures, Device>();

@Component({
  selector: 'app-devices',
  imports: [HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, HlmTextareaImports, DataTable],
  templateUrl: './devices.html',
})
export class Devices {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly devices = signal<Device[]>([]);
  readonly tags = signal<Tag[]>([]);
  readonly subnets = signal<Subnet[]>([]);
  readonly tagFilter = signal('');
  readonly selected = signal<number[]>([]);
  readonly addOpen = signal(false);
  readonly bulkOpen = signal(false);
  readonly name = signal('');
  readonly description = signal('');
  readonly assignIp = signal(false);
  readonly subnetId = signal('');
  readonly ipId = signal('');
  readonly available = signal<{ id: number; ip: string }[]>([]);
  readonly bulkNames = signal('');
  readonly bulkTagId = signal('');
  readonly formError = signal('');

  readonly columns = computed(() => {
    const selected = this.selected();
    return deviceColumns.columns([
      deviceColumns.display({
        id: 'select',
        header: 'Select',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(TableCheck, {
            inputs: {
              label: `Select ${row.original.name}`,
              checked: selected.includes(row.original.id),
              changed: (checked: boolean) => this.toggleSelected(row.original.id, checked),
            },
          }),
      }),
      deviceColumns.accessor('name', {
        header: 'Name',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(TableLink, {
            inputs: { link: ['/devices', row.original.id], label: row.original.name },
          }),
      }),
      deviceColumns.accessor((row) => (row.ip_addresses ?? []).map((ip) => ip.ip).join(', '), {
        id: 'addresses',
        header: 'Addresses',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(TableText, { inputs: { text: getValue(), mono: true } }),
      }),
      deviceColumns.accessor((row) => (row.tags ?? []).map((tag) => tag.name).join(', '), {
        id: 'tags',
        header: 'Tags',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(TableBadges, {
            inputs: { items: (row.original.tags ?? []).map((tag) => tag.name) },
          }),
      }),
    ]);
  });

  constructor() {
    void this.load();
  }

  async filterTag(tag: string): Promise<void> {
    this.tagFilter.set(tag);
    await this.reload();
  }

  toggleSelected(id: number, checked: boolean): void {
    this.selected.update((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id),
    );
  }

  async onSubnetChange(id: string): Promise<void> {
    this.subnetId.set(id);
    this.ipId.set('');
    if (!id) {
      this.available.set([]);
      return;
    }
    this.available.set(await this.api.availableIps(Number(id)));
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim()) {
      this.formError.set('Name is required.');
      return;
    }
    this.formError.set('');
    try {
      const created = await this.api.createDevice({
        name: this.name().trim(),
        description: this.description().trim(),
      });
      if (this.assignIp() && this.ipId()) {
        await this.api.assignIp(created.id, Number(this.ipId()));
      }
      this.addOpen.set(false);
      toast.success('Device created');
      await this.reload();
    } catch (err) {
      this.formError.set(errorMessage(err));
    }
  }

  async bulkCreate(event: Event): Promise<void> {
    event.preventDefault();
    const names = this.bulkNames()
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!names.length) {
      this.formError.set('Enter one device name per line.');
      return;
    }
    try {
      await this.api.bulkCreateDevices(names);
      this.bulkOpen.set(false);
      toast.success('Devices created');
      await this.reload();
    } catch (err) {
      this.formError.set(errorMessage(err));
    }
  }

  async assignSelectedTag(): Promise<void> {
    if (!this.bulkTagId() || !this.selected().length) return;
    try {
      await this.api.bulkAssignTags(this.selected(), Number(this.bulkTagId()));
      this.selected.set([]);
      toast.success('Tags assigned');
      await this.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    try {
      const [tags, subnets] = await Promise.all([this.api.tags(), this.api.subnets(false)]);
      this.tags.set(tags);
      this.subnets.set(subnets.items ?? []);
      await this.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.loading.set(false);
    }
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      this.devices.set(await this.api.devices({ tag: this.tagFilter() || undefined }));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
