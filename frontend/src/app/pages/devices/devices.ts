import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideListPlus, lucidePlus, lucideServer, lucideTag, lucideTrash2, lucideX } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Device, Subnet, Tag } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { CellLink, RowMenu, Search, type RowAction } from '../../shared/kit';
import { AddressesCell, SelectCell, SubnetCell, TagsCell } from './device-cells';

const col = createColumnHelper<DataTableFeatures, Device>();

@Component({
  selector: 'app-devices',
  imports: [
    NgIcon,
    HlmButtonImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmSwitchImports,
    HlmTextareaImports,
    DataTable,
    Confirm,
    Search,
  ],
  providers: [provideIcons({ lucidePlus, lucideListPlus, lucideX, lucideServer, lucideExternalLink, lucideTag, lucideTrash2 })],
  host: { class: 'flex flex-col gap-4' },
  templateUrl: './devices.html',
})
export class Devices {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly devices = signal<Device[]>([]);
  readonly tags = signal<Tag[]>([]);
  readonly subnets = signal<Subnet[]>([]);
  readonly query = signal('');
  readonly tagFilter = signal('');
  readonly selected = signal<number[]>([]);
  readonly bulkTagId = signal<number | null>(null);

  readonly addOpen = signal(false);
  readonly bulkOpen = signal(false);
  readonly name = signal('');
  readonly description = signal('');
  readonly assignIp = signal(false);
  readonly subnetId = signal<number | null>(null);
  readonly ipId = signal<number | null>(null);
  readonly available = signal<{ id: number; ip: string }[]>([]);
  readonly bulkNames = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);

  readonly tagTarget = signal<Device | null>(null);
  readonly tagTargetId = signal<number | null>(null);
  readonly pendingDelete = signal<Device | null>(null);

  readonly tagFilterText = (value: string) => value || 'All tags';
  readonly tagName = (id: number | null) => this.tags().find((tag) => tag.id === id)?.name ?? '';
  readonly subnetName = (id: number | null) => {
    const subnet = this.subnets().find((item) => item.id === id);
    return subnet ? `${subnet.name} · ${subnet.cidr}` : '';
  };
  readonly ipText = (id: number | null) => this.available().find((ip) => ip.id === id)?.ip ?? '';

  readonly bulkCount = computed(() => this.parseNames(this.bulkNames()).length);

  readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.devices();
    return this.devices().filter(
      (device) =>
        device.name.toLowerCase().includes(q) ||
        (device.description ?? '').toLowerCase().includes(q) ||
        (device.ip_addresses ?? []).some((ip) => ip.ip.includes(q) || (ip.hostname ?? '').toLowerCase().includes(q)),
    );
  });

  readonly canSelect = computed(() => this.session.can('assign_device_tag'));

  readonly columns = computed(() => {
    const selected = this.selected();
    const visibleIds = this.visible().map((device) => device.id);
    const allChecked = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
    const someChecked = !allChecked && visibleIds.some((id) => selected.includes(id));
    const canDelete = this.session.can('delete_device');
    const canTag = this.session.can('assign_device_tag');

    const columns = [
      col.accessor('name', {
        header: 'Name',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(CellLink, {
            inputs: { link: ['/devices', row.original.id], label: row.original.name, hint: row.original.description ?? '' },
          }),
      }),
      col.accessor((row) => row.ip_addresses?.[0]?.ip ?? '', {
        id: 'addresses',
        header: 'Addresses',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(AddressesCell, { inputs: { addresses: (row.original.ip_addresses ?? []).map((ip) => ip.ip) } }),
      }),
      col.accessor((row) => row.ip_addresses?.[0]?.subnet_name ?? '', {
        id: 'subnet',
        header: 'Subnet',
        sortFn: 'alphanumeric',
        meta: { className: 'hidden lg:table-cell' },
        cell: ({ row }) =>
          flexRenderComponent(SubnetCell, {
            inputs: { name: row.original.ip_addresses?.[0]?.subnet_name ?? '', site: row.original.ip_addresses?.[0]?.site ?? '' },
          }),
      }),
      col.accessor((row) => (row.tags ?? []).map((tag) => tag.name).join(', '), {
        id: 'tags',
        header: 'Tags',
        sortFn: 'alphanumeric',
        cell: ({ row }) => flexRenderComponent(TagsCell, { inputs: { tags: row.original.tags ?? [] } }),
      }),
      col.display({
        id: 'actions',
        header: () => '',
        enableSorting: false,
        meta: { className: 'w-12' },
        cell: ({ row }) => {
          const device = row.original;
          const actions: RowAction[] = [
            { label: 'Open', icon: 'lucideExternalLink', run: () => void this.router.navigate(['/devices', device.id]) },
          ];
          if (canTag) actions.push({ label: 'Assign tag', icon: 'lucideTag', run: () => this.openTagFor(device) });
          if (canDelete) actions.push({ label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingDelete.set(device) });
          return flexRenderComponent(RowMenu, { inputs: { actions, label: device.name } });
        },
      }),
    ];

    if (!this.canSelect()) return col.columns(columns);
    return col.columns([
      col.display({
        id: 'select',
        enableSorting: false,
        meta: { className: 'w-10' },
        header: () =>
          flexRenderComponent(SelectCell, {
            inputs: {
              label: 'Select all devices shown',
              checked: allChecked,
              indeterminate: someChecked,
              changed: (checked: boolean) => this.selectAll(checked),
            },
          }),
        cell: ({ row }) =>
          flexRenderComponent(SelectCell, {
            inputs: {
              label: `Select ${row.original.name}`,
              checked: selected.includes(row.original.id),
              changed: (checked: boolean) => this.toggleSelected(row.original.id, checked),
            },
          }),
      }),
      ...columns,
    ]);
  });

  constructor() {
    const params = this.route.snapshot.queryParamMap;
    this.tagFilter.set(params.get('tag') ?? '');
    void this.load().then(() => {
      if (params.get('new') && this.session.can('add_device')) this.openAdd();
      if (params.get('bulk') && this.session.can('add_device')) this.openBulk();
    });
  }

  async filterTag(tag: string): Promise<void> {
    this.tagFilter.set(tag);
    this.selected.set([]);
    void this.router.navigate([], { queryParams: { tag: tag || null }, replaceUrl: true });
    await this.reload();
  }

  toggleSelected(id: number, checked: boolean): void {
    this.selected.update((current) => (checked ? [...new Set([...current, id])] : current.filter((item) => item !== id)));
  }

  selectAll(checked: boolean): void {
    const ids = this.visible().map((device) => device.id);
    this.selected.update((current) =>
      checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)),
    );
  }

  openAdd(): void {
    this.name.set('');
    this.description.set('');
    this.assignIp.set(false);
    this.subnetId.set(null);
    this.ipId.set(null);
    this.available.set([]);
    this.formError.set('');
    this.addOpen.set(true);
  }

  openBulk(): void {
    this.bulkNames.set('');
    this.formError.set('');
    this.bulkOpen.set(true);
  }

  openTagFor(device: Device): void {
    this.tagTargetId.set(null);
    this.tagTarget.set(device);
  }

  async onSubnetChange(id: number | null): Promise<void> {
    this.subnetId.set(id);
    this.ipId.set(null);
    if (!id) {
      this.available.set([]);
      return;
    }
    try {
      this.available.set(await this.api.availableIps(id));
    } catch (err) {
      this.formError.set(errorMessage(err));
    }
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim()) {
      this.formError.set('Name is required.');
      return;
    }
    if (this.assignIp() && !this.ipId()) {
      this.formError.set('Choose an address, or turn off "Assign an address".');
      return;
    }
    this.formError.set('');
    this.saving.set(true);
    try {
      const created = await this.api.createDevice({ name: this.name().trim(), description: this.description().trim() });
      const ip = this.ipId();
      if (this.assignIp() && ip) await this.api.assignIp(created.id, ip);
      this.addOpen.set(false);
      toast.success(`${created.name || this.name().trim()} created`);
      await this.reload();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async bulkCreate(event: Event): Promise<void> {
    event.preventDefault();
    const names = this.parseNames(this.bulkNames());
    if (!names.length) {
      this.formError.set('Enter one device name per line.');
      return;
    }
    this.saving.set(true);
    try {
      await this.api.bulkCreateDevices(names);
      this.bulkOpen.set(false);
      toast.success(`${names.length} ${names.length === 1 ? 'device' : 'devices'} created`);
      await this.reload();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async applyBulkTag(): Promise<void> {
    const tagId = this.bulkTagId();
    const ids = this.selected();
    if (!tagId || !ids.length) return;
    try {
      await this.api.bulkAssignTags(ids, tagId);
      toast.success(`Tagged ${ids.length} ${ids.length === 1 ? 'device' : 'devices'} ${this.tagName(tagId)}`);
      this.selected.set([]);
      this.bulkTagId.set(null);
      await this.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async applyTagToOne(event: Event): Promise<void> {
    event.preventDefault();
    const device = this.tagTarget();
    const tagId = this.tagTargetId();
    if (!device || !tagId) return;
    try {
      await this.api.assignTag(device.id, tagId);
      toast.success(`Tagged ${device.name} ${this.tagName(tagId)}`);
      this.tagTarget.set(null);
      await this.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const device = this.pendingDelete();
    if (!device) return;
    try {
      await this.api.deleteDevice(device.id);
      toast.success(`${device.name} deleted`);
      this.selected.update((ids) => ids.filter((id) => id !== device.id));
      await this.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  private parseNames(text: string): string[] {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }

  private async load(): Promise<void> {
    try {
      const [tags, subnets] = await Promise.all([this.api.tags(), this.api.subnets(false)]);
      this.tags.set(tags);
      this.subnets.set(subnets.items ?? []);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    await this.reload();
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      this.devices.set(await this.api.devices({ tag: this.tagFilter() || undefined }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
