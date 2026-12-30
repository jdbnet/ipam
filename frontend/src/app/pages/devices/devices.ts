import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideExternalLink, lucideListPlus, lucidePlus, lucideServer, lucideTag, lucideTrash2, lucideX } from '@ng-icons/lucide';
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
import { queryParam, queryState } from '../../core/query-state';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { CellLink, RowMenu, Search, type RowAction } from '../../shared/kit';
import { AddressesCell, SelectCell, SubnetCell, TagsCell } from './device-cells';

const col = createColumnHelper<DataTableFeatures, Device>();

const siteOf = (subnet: Subnet) => subnet.site?.trim() || 'Unassigned';
const siteNames = (subnets: Subnet[]) => [...new Set(subnets.map(siteOf))].sort((a, b) => a.localeCompare(b));

function safeSubnetReturn(value: string | null): string {
  if (!value || !value.startsWith('/subnets/') || value.startsWith('//') || value.includes('://')) return '';
  return value;
}

interface BulkRow {
  key: number;
  name: string;
  ip: string;
  status: 'idle' | 'checking' | 'free' | 'taken';
}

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
  providers: [provideIcons({ lucidePlus, lucideListPlus, lucideCheck, lucideX, lucideServer, lucideExternalLink, lucideTag, lucideTrash2 })],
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
  readonly page = signal(1);
  readonly sort = signal('');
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
  readonly bulkRows = signal<BulkRow[]>([]);
  readonly formError = signal('');
  readonly saving = signal(false);
  private nextBulkKey = 1;
  private returnTo = '';
  private readonly ipTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly ipChecks = new Map<number, number>();

  readonly tagTarget = signal<Device | null>(null);
  readonly tagTargetId = signal<number | null>(null);
  readonly pendingDelete = signal<Device | null>(null);

  readonly tagFilterText = (value: string) => value || 'All tags';
  readonly tagName = (id: number | null) => this.tags().find((tag) => tag.id === id)?.name ?? '';
  readonly site = signal('');
  readonly sites = computed(() => siteNames(this.subnets()));
  readonly subnetsForSite = computed(() => this.subnets().filter((subnet) => siteOf(subnet) === this.site()));
  readonly siteText = (value: string) => value;
  readonly subnetName = (id: number | null) => {
    const subnet = this.subnets().find((item) => item.id === id);
    return subnet ? `${subnet.name} · ${subnet.cidr}` : '';
  };
  readonly ipText = (id: number | null) => this.available().find((ip) => ip.id === id)?.ip ?? '';

  readonly bulkCount = computed(() => this.bulkRows().filter((row) => row.name.trim()).length);
  readonly bulkReady = computed(() => {
    const rows = this.bulkRows().filter((row) => row.name.trim() || row.ip.trim());
    return rows.length > 0 && rows.every((row) => row.name.trim() !== '' && this.ipMark(row) !== 'taken' && this.ipMark(row) !== 'checking');
  });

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
    queryState({
      q: queryParam(this.query, ''),
      tag: queryParam(this.tagFilter, ''),
      sort: queryParam(this.sort, ''),
      page: queryParam(this.page, 1),
    });
    let shownTag = this.tagFilter();
    effect(() => {
      const tag = this.tagFilter();
      if (tag === shownTag) return;
      shownTag = tag;
      untracked(() => {
        this.selected.set([]);
        void this.reload();
      });
    });
    const params = this.route.snapshot.queryParamMap;
    const subnet = Number(params.get('subnet'));
    this.returnTo = safeSubnetReturn(params.get('return'));
    void this.load().then(async () => {
      if (params.get('new') && this.session.can('add_device')) {
        if (Number.isInteger(subnet) && subnet > 0) await this.openAddForSubnet(subnet);
        else this.openAdd();
      }
      if (params.get('bulk') && this.session.can('add_device')) this.openBulk();
    });
  }

  onAddState(state: 'open' | 'closed'): void {
    const closing = this.addOpen() && state === 'closed';
    this.addOpen.set(state === 'open');
    if (closing) this.leaveAdd();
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
    this.site.set('');
    this.subnetId.set(null);
    this.ipId.set(null);
    this.available.set([]);
    this.formError.set('');
    this.addOpen.set(true);
  }

  private async openAddForSubnet(id: number): Promise<void> {
    this.openAdd();
    if (!this.session.can('add_device_ip')) return;
    const subnet = this.subnets().find((item) => item.id === id);
    this.assignIp.set(true);
    this.site.set(subnet ? siteOf(subnet) : '');
    await this.onSubnetChange(id);
  }

  onSiteChange(site: string | null): void {
    this.site.set(site ?? '');
    this.subnetId.set(null);
    this.ipId.set(null);
    this.available.set([]);
  }

  openBulk(): void {
    this.clearIpTimers();
    this.bulkRows.set([this.blankRow()]);
    this.formError.set('');
    this.bulkOpen.set(true);
  }

  ipMark(row: BulkRow): 'none' | 'checking' | 'free' | 'taken' {
    const ip = row.ip.trim();
    if (!ip) return 'none';
    if (this.bulkRows().filter((item) => item.ip.trim() === ip).length > 1) return 'taken';
    return row.status === 'idle' ? 'checking' : row.status;
  }

  setBulkName(key: number, value: string): void {
    if (!value.includes('\n')) {
      this.bulkRows.update((rows) => rows.map((row) => (row.key === key ? { ...row, name: value } : row)));
      return;
    }
    const lines = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    this.bulkRows.update((rows) => {
      const index = rows.findIndex((row) => row.key === key);
      if (index < 0) return rows;
      const next = [...rows];
      next[index] = { ...next[index], name: lines[0] ?? '' };
      next.splice(index + 1, 0, ...lines.slice(1).map((name) => ({ ...this.blankRow(), name })));
      return next;
    });
  }

  setBulkIp(key: number, ip: string): void {
    const trimmed = ip.trim();
    this.bulkRows.update((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ip, status: trimmed ? 'checking' : 'idle' } : row)),
    );
    const pending = this.ipTimers.get(key);
    if (pending) clearTimeout(pending);
    if (!trimmed) return;
    const generation = (this.ipChecks.get(key) ?? 0) + 1;
    this.ipChecks.set(key, generation);
    this.ipTimers.set(
      key,
      setTimeout(() => void this.checkBulkIp(key, trimmed, generation), 250),
    );
  }

  onBulkTab(event: KeyboardEvent, index: number): void {
    if (event.key !== 'Tab' || event.shiftKey) return;
    const rows = this.bulkRows();
    if (index !== rows.length - 1) return;
    const row = rows[index];
    if (!row.name.trim() && !row.ip.trim()) return;
    event.preventDefault();
    const added = this.blankRow();
    this.bulkRows.update((list) => [...list, added]);
    setTimeout(() => document.getElementById(`bulk-name-${added.key}`)?.focus());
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
      if (this.leaveAdd()) return;
      await this.reload();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async bulkCreate(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.bulkReady()) return;
    const devices = this.bulkRows()
      .filter((row) => row.name.trim())
      .map((row) => ({ name: row.name.trim(), ip: row.ip.trim() || undefined }));
    this.saving.set(true);
    this.formError.set('');
    try {
      await this.api.bulkCreateDevices(devices);
      this.clearIpTimers();
      this.bulkOpen.set(false);
      toast.success(`${devices.length} ${devices.length === 1 ? 'device' : 'devices'} created`);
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

  private leaveAdd(): boolean {
    const target = this.returnTo;
    if (!target) return false;
    this.returnTo = '';
    void this.router.navigateByUrl(target, { replaceUrl: true });
    return true;
  }

  private blankRow(): BulkRow {
    return { key: this.nextBulkKey++, name: '', ip: '', status: 'idle' };
  }

  private clearIpTimers(): void {
    for (const timer of this.ipTimers.values()) clearTimeout(timer);
    this.ipTimers.clear();
    this.ipChecks.clear();
  }

  private async checkBulkIp(key: number, ip: string, generation: number): Promise<void> {
    let free = false;
    try {
      free = (await this.api.ipAvailability(ip)).free;
    } catch {
      free = false;
    }
    if (this.ipChecks.get(key) !== generation) return;
    this.bulkRows.update((rows) =>
      rows.map((row) => (row.key === key && row.ip.trim() === ip ? { ...row, status: free ? 'free' : 'taken' } : row)),
    );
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
