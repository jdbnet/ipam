import { Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideDownload,
  lucideExternalLink,
  lucideHistory,
  lucideLink,
  lucideMapPin,
  lucideNetwork,
  lucidePencil,
  lucideServer,
  lucideStickyNote,
  lucideWifi,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmScrollAreaImports } from '@spartan-ng/helm/scroll-area';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { NgScrollbarModule } from 'ngx-scrollbar';
import { Api, errorMessage } from '../../core/api';
import { formatLocalTime } from '../../core/datetime';
import type { Device, DhcpPool, Subnet, SubnetIp } from '../../core/models';
import { PageTitle } from '../../core/page';
import { queryParam, queryState } from '../../core/query-state';
import { Session } from '../../core/session';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { CopyButton } from '../../shared/copy-button';
import { FieldValues } from '../../shared/field-values';
import { Unsaved } from '../../shared/unsaved';
import { Count, Empty, Meter, RowMenu, type RowAction, Search, StatCard, Status, usageTone } from '../../shared/kit';
import { MonoCell } from '../devices/device-cells';
import { AddressMap } from './address-map';
import { HostnameCell } from './hostname-cell';

type AddressFilter = 'all' | 'used' | 'free' | 'dhcp';
type HistoryItem = { timestamp?: string; action?: string; details?: string };

const col = createColumnHelper<DataTableFeatures, SubnetIp>();
const isDhcp = (ip: SubnetIp) => (ip.hostname ?? '').toLowerCase() === 'dhcp';
const isUsed = (ip: SubnetIp) => !!ip.hostname || !!ip.device_id;

@Component({
  selector: 'app-subnet-detail',
  imports: [
    NgIcon,
    NgScrollbarModule,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCommandImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmScrollAreaImports,
    HlmSkeletonImports,
    HlmTabsImports,
    HlmTextareaImports,
    Count,
    DataTable,
    Empty,
    FieldValues,
    Unsaved,
    AddressMap,
    CopyButton,
    Meter,
    Search,
    StatCard,
    Status,
  ],
  providers: [
    provideIcons({
      lucideDownload,
      lucideNetwork,
      lucidePencil,
      lucideMapPin,
      lucideServer,
      lucideWifi,
      lucideHistory,
      lucideStickyNote,
      lucideExternalLink,
      lucideLink,
    }),
  ],
  templateUrl: './subnet-detail.html',
})
export class SubnetDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly title = inject(PageTitle);

  readonly unsaved = viewChild(Unsaved);
  private readonly fieldValues = viewChild(FieldValues);
  readonly hasUnsaved = computed(() => !!this.fieldValues()?.dirty());
  readonly loading = signal(true);
  readonly error = signal('');
  readonly subnet = signal<Subnet | null>(null);
  readonly pool = signal<DhcpPool | null>(null);
  readonly filter = signal<AddressFilter>('all');
  readonly query = signal('');
  readonly layout = signal<'list' | 'map'>('list');
  readonly picked = signal<number | null>(null);
  readonly pickedIp = computed(() => this.addresses().find((ip) => ip.id === this.picked()) ?? null);
  readonly pickedActions = computed(() => {
    this.session.permissions();
    const ip = this.pickedIp();
    return ip ? this.actionsFor(ip) : [];
  });
  readonly page = signal(1);
  readonly sort = signal('');

  readonly dhcpOpen = signal(false);
  readonly dhcp = signal({ start_ip: '', end_ip: '', excluded_ips: '' });
  readonly dhcpError = signal('');
  readonly dhcpSaving = signal(false);

  readonly noteOpen = signal(false);
  readonly noteIp = signal<SubnetIp | null>(null);
  readonly noteText = signal('');
  readonly noteSaving = signal(false);

  readonly assignOpen = signal(false);
  readonly assignIp = signal<SubnetIp | null>(null);
  readonly assigning = signal(false);
  readonly devices = signal<Device[]>([]);
  readonly matches = (value: string, search: string) => value.toLowerCase().includes(search.trim().toLowerCase());
  readonly canAssign = computed(() => {
    this.session.permissions();
    return this.session.can('add_device_ip');
  });

  readonly historyOpen = signal(false);
  readonly historyIp = signal('');
  readonly historyLoading = signal(false);
  readonly history = signal<HistoryItem[]>([]);
  readonly formatTime = formatLocalTime;

  readonly addresses = computed(() => this.subnet()?.ip_addresses ?? []);

  readonly counts = computed(() => {
    const all = this.addresses();
    const used = all.filter(isUsed).length;
    return {
      all: all.length,
      used,
      free: all.length - used,
      dhcp: all.filter(isDhcp).length,
      devices: all.filter((ip) => !!ip.device_id).length,
      percent: all.length ? Math.round((used / all.length) * 1000) / 10 : 0,
    };
  });

  readonly rows = computed(() => {
    const filter = this.filter();
    const term = this.query().trim().toLowerCase();
    const all = this.addresses();
    return all.filter((ip) => {
      if (filter === 'used' && !isUsed(ip)) return false;
      if (filter === 'free' && isUsed(ip)) return false;
      if (filter === 'dhcp' && !isDhcp(ip)) return false;
      if (!term) return true;
      // A whole address means that one, not also .10 and .100.
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(term) && all.some((item) => item.ip === term)) return ip.ip === term;
      return [ip.ip, ip.hostname, ip.notes].some((value) => (value ?? '').toLowerCase().includes(term));
    });
  });

  readonly tone = computed(() => usageTone(this.counts().percent));

  readonly columns = computed(() => {
    this.session.permissions();
    return col.columns([
      col.accessor('ip', {
        header: 'Address',
        sortFn: 'alphanumeric',
        meta: { className: 'sm:w-44' },
        cell: ({ getValue }) => flexRenderComponent(MonoCell, { inputs: { text: getValue() } }),
      }),
      col.accessor((row) => row.hostname ?? '', {
        id: 'hostname',
        header: 'Hostname',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(HostnameCell, {
            inputs: { hostname: row.original.hostname ?? '', deviceId: row.original.device_id ?? null },
          }),
      }),
      col.accessor((row) => row.notes ?? '', {
        id: 'notes',
        header: 'Notes',
        sortFn: 'text',
        meta: { className: 'text-subtle max-w-80 truncate hidden md:table-cell' },
      }),
      col.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        meta: { className: 'w-12' },
        cell: ({ row }) =>
          flexRenderComponent(RowMenu, { inputs: { actions: this.actionsFor(row.original), label: row.original.ip } }),
      }),
    ]);
  });

  constructor() {
    queryState({
      q: queryParam(this.query, ''),
      show: queryParam(this.filter, 'all'),
      view: queryParam(this.layout, 'list'),
      sort: queryParam(this.sort, ''),
      page: queryParam(this.page, 1),
    });
    inject(DestroyRef).onDestroy(() => this.title.detail.set(''));
    void this.load();
  }

  exportUrl(): string {
    const subnet = this.subnet();
    return subnet ? this.api.subnetExportUrl(subnet.id) : '';
  }

  addDevice(ip = ''): void {
    const subnet = this.subnet();
    if (!subnet) return;
    void this.router.navigate(['/devices'], {
      // Back to this view of the subnet afterwards.
      queryParams: { new: 1, subnet: subnet.id, ip: ip || null, return: this.router.url },
    });
  }

  async assignNextFree(): Promise<void> {
    const subnet = this.subnet();
    if (!subnet) return;
    try {
      const next = (await this.api.availableIps(subnet.id))[0];
      const row = this.addresses().find((item) => item.id === next?.id);
      if (row) await this.openAssign(row);
      else toast.error('This subnet has no free addresses');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async openAssign(ip: SubnetIp): Promise<void> {
    this.assignIp.set(ip);
    this.assignOpen.set(true);
    if (!this.session.can('view_devices')) return;
    try {
      this.devices.set(await this.api.devices());
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async assignTo(device: Device): Promise<void> {
    const ip = this.assignIp();
    if (!ip || this.assigning()) return;
    this.assigning.set(true);
    try {
      await this.api.assignIp(device.id, ip.id);
      this.assignOpen.set(false);
      toast.success(`${ip.ip} assigned to ${device.name}`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.assigning.set(false);
    }
  }

  createFor(ip: SubnetIp): void {
    this.assignOpen.set(false);
    this.addDevice(ip.ip);
  }

  editSubnet(): void {
    const subnet = this.subnet();
    if (subnet) void this.router.navigate(['/subnets'], { queryParams: { site: subnet.site || null, edit: subnet.id } });
  }

  openNote(ip: SubnetIp): void {
    this.noteIp.set(ip);
    this.noteText.set(ip.notes ?? '');
    this.noteOpen.set(true);
  }

  async saveNote(event: Event): Promise<void> {
    event.preventDefault();
    const ip = this.noteIp();
    if (!ip) return;
    this.noteSaving.set(true);
    try {
      const notes = this.noteText().trim();
      await this.api.patchIpNotes(ip.id, notes);
      this.subnet.update((subnet) =>
        subnet
          ? { ...subnet, ip_addresses: (subnet.ip_addresses ?? []).map((item) => (item.id === ip.id ? { ...item, notes } : item)) }
          : subnet,
      );
      this.noteOpen.set(false);
      toast.success(`Note saved for ${ip.ip}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.noteSaving.set(false);
    }
  }

  async openDhcp(): Promise<void> {
    const pool = this.pool();
    this.dhcp.set({ start_ip: pool?.start_ip ?? '', end_ip: pool?.end_ip ?? '', excluded_ips: pool?.excluded_ips ?? '' });
    this.dhcpError.set('');
    this.dhcpOpen.set(true);
  }

  patchDhcp(partial: Partial<{ start_ip: string; end_ip: string; excluded_ips: string }>): void {
    this.dhcp.update((current) => ({ ...current, ...partial }));
  }

  async saveDhcp(event: Event): Promise<void> {
    event.preventDefault();
    const subnet = this.subnet();
    if (!subnet) return;
    this.dhcpError.set('');
    this.dhcpSaving.set(true);
    try {
      await this.api.setDhcp(subnet.id, this.dhcp());
      this.dhcpOpen.set(false);
      toast.success('DHCP pool saved');
      await this.load();
    } catch (err) {
      this.dhcpError.set(errorMessage(err));
    } finally {
      this.dhcpSaving.set(false);
    }
  }

  async openHistory(ip: string): Promise<void> {
    this.historyIp.set(ip);
    this.history.set([]);
    this.historyLoading.set(true);
    this.historyOpen.set(true);
    try {
      this.history.set(await this.api.ipHistory(ip));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.historyLoading.set(false);
    }
  }

  private actionsFor(ip: SubnetIp): RowAction[] {
    const actions: RowAction[] = [];
    if (!isUsed(ip) && this.canAssign()) {
      actions.push({ label: 'Assign to device', icon: 'lucideLink', run: () => void this.openAssign(ip) });
    }
    if (this.session.can('edit_subnet')) {
      actions.push({ label: ip.notes ? 'Edit note' : 'Add note', icon: 'lucideStickyNote', run: () => this.openNote(ip) });
    }
    actions.push({ label: 'History', icon: 'lucideHistory', run: () => void this.openHistory(ip.ip) });
    if (ip.device_id) {
      actions.push({
        label: 'Open device',
        icon: 'lucideExternalLink',
        run: () => void this.router.navigate(['/devices', ip.device_id]),
      });
    }
    return actions;
  }

  private async load(): Promise<void> {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    try {
      const subnet = await this.api.subnet(id);
      this.subnet.set(subnet);
      this.title.detail.set(subnet.name);
      this.error.set('');
      if (this.session.can('view_dhcp') || this.session.can('configure_dhcp')) {
        const data = await this.api.getDhcp(id).catch(() => null);
        this.pool.set(data?.pools?.[0] ?? null);
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
