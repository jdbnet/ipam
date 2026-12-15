import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideClock,
  lucideHistory,
  lucideMapPin,
  lucideNetwork,
  lucideServer,
  lucidePlus,
  lucideTag,
  lucideTrash2,
  lucideUnlink,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { formatLocalTime, parseApiTimestamp } from '../../core/datetime';
import type { Device, IpOnDevice, Subnet, Tag } from '../../core/models';
import { PageTitle } from '../../core/page';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { FieldValues } from '../../shared/field-values';
import { MonoCell } from '../devices/device-cells';
import { CellLink, Empty, RowMenu, StatCard, TagChip, type RowAction } from '../../shared/kit';

const col = createColumnHelper<DataTableFeatures, IpOnDevice>();

interface HistoryItem {
  ip?: string;
  hostname?: string;
  timestamp?: string;
  action?: string;
}

@Component({
  selector: 'app-device-detail',
  imports: [
    RouterLink,
    NgIcon,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmTextareaImports,
    DataTable,
    Confirm,
    Empty,
    FieldValues,
    StatCard,
    TagChip,
  ],
  providers: [
    provideIcons({ lucidePlus, lucideTrash2, lucideMapPin, lucideNetwork, lucideServer, lucideTag, lucideClock, lucideHistory, lucideUnlink }),
  ],
  host: { class: 'flex flex-col gap-4 md:gap-6' },
  templateUrl: './device-detail.html',
})
export class DeviceDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly page = inject(PageTitle);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly device = signal<Device | null>(null);
  readonly tags = signal<Tag[]>([]);
  readonly subnets = signal<Subnet[]>([]);
  readonly name = signal('');
  readonly description = signal('');
  readonly saving = signal(false);
  readonly assignOpen = signal(false);
  readonly site = signal('');
  readonly subnetSites = computed(() => [...new Set(this.subnets().map((subnet) => subnet.site?.trim() || 'Unassigned'))].sort((a, b) => a.localeCompare(b)));
  readonly subnetsForSite = computed(() => this.subnets().filter((subnet) => (subnet.site?.trim() || 'Unassigned') === this.site()));
  readonly siteText = (value: string) => value;
  readonly subnetId = signal<number | null>(null);
  readonly ipId = signal<number | null>(null);
  readonly available = signal<{ id: number; ip: string }[]>([]);
  readonly history = signal<HistoryItem[]>([]);
  readonly deleteOpen = signal(false);
  readonly addTagValue = signal<number | null>(null);
  readonly formatTime = formatLocalTime;

  readonly addresses = computed(() => this.device()?.ip_addresses ?? []);
  readonly dirty = computed(() => {
    const device = this.device();
    return !!device && (this.name().trim() !== device.name || this.description().trim() !== (device.description ?? ''));
  });
  readonly sites = computed(() => [...new Set(this.addresses().map((ip) => ip.site || 'No site'))]);
  readonly subnetCount = computed(() => new Set(this.addresses().map((ip) => ip.subnet_id)).size);
  readonly unusedTags = computed(() => {
    const has = new Set((this.device()?.tags ?? []).map((tag) => tag.id));
    return this.tags().filter((tag) => !has.has(tag.id));
  });
  readonly sortedHistory = computed(() =>
    [...this.history()].sort(
      (a, b) => (parseApiTimestamp(b.timestamp)?.getTime() ?? 0) - (parseApiTimestamp(a.timestamp)?.getTime() ?? 0),
    ),
  );
  readonly lastChange = computed(() => this.sortedHistory()[0]);
  readonly lastChangeAgo = computed(() => {
    const when = parseApiTimestamp(this.lastChange()?.timestamp);
    if (!when) return '—';
    const minutes = Math.max(0, Math.round((Date.now() - when.getTime()) / 60000));
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  });

  readonly tagName = (id: number | null) => this.tags().find((tag) => tag.id === id)?.name ?? '';
  readonly subnetName = (id: number | null) => {
    const subnet = this.subnets().find((item) => item.id === id);
    return subnet ? `${subnet.name} · ${subnet.cidr}` : '';
  };
  readonly ipText = (id: number | null) => this.available().find((ip) => ip.id === id)?.ip ?? '';

  readonly columns = computed(() => {
    const canRemove = this.session.can('remove_device_ip') || this.session.can('edit_device');
    return col.columns([
      col.accessor('ip', {
        header: 'Address',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(MonoCell, { inputs: { text: getValue() } }),
      }),
      col.accessor('subnet_name', {
        header: 'Subnet',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          row.original.subnet_id
            ? flexRenderComponent(CellLink, {
                inputs: {
                  link: ['/subnets', row.original.subnet_id],
                  label: row.original.subnet_name ?? '',
                  hint: row.original.cidr ?? '',
                },
              })
            : '—',
      }),
      col.accessor('site', { header: 'Site', sortFn: 'alphanumeric', cell: ({ getValue }) => getValue() || '—' }),
      col.display({
        id: 'actions',
        header: () => '',
        enableSorting: false,
        meta: { className: 'w-12' },
        cell: ({ row }) => {
          const actions: RowAction[] = canRemove
            ? [{ label: 'Release address', icon: 'lucideUnlink', destructive: true, run: () => void this.removeAddress(row.original) }]
            : [];
          return flexRenderComponent(RowMenu, { inputs: { actions, label: row.original.ip } });
        },
      }),
    ]);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.page.detail.set(''));
    void this.load();
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const device = this.device();
    if (!device) return;
    if (!this.name().trim()) {
      toast.error('Name is required');
      return;
    }
    this.saving.set(true);
    try {
      const updated = await this.api.updateDevice(device.id, {
        name: this.name().trim(),
        description: this.description().trim(),
      });
      this.device.set({ ...device, ...updated });
      this.page.detail.set(updated.name ?? this.name().trim());
      toast.success('Device saved');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  resetForm(): void {
    const device = this.device();
    this.name.set(device?.name ?? '');
    this.description.set(device?.description ?? '');
  }

  async assignTag(tagId: number | null): Promise<void> {
    const device = this.device();
    if (!device || !tagId) return;
    this.addTagValue.set(tagId);
    try {
      await this.api.assignTag(device.id, tagId);
      await this.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.addTagValue.set(null);
    }
  }

  async removeTag(tag: Tag): Promise<void> {
    const device = this.device();
    if (!device) return;
    try {
      await this.api.removeTag(device.id, tag.id);
      await this.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  openAssign(): void {
    this.site.set('');
    this.subnetId.set(null);
    this.ipId.set(null);
    this.available.set([]);
    this.assignOpen.set(true);
  }

  onSiteChange(site: string | null): void {
    this.site.set(site ?? '');
    this.subnetId.set(null);
    this.ipId.set(null);
    this.available.set([]);
  }

  async onSubnetChange(id: number | null): Promise<void> {
    this.subnetId.set(id);
    this.ipId.set(null);
    try {
      this.available.set(id ? await this.api.availableIps(id) : []);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async assignAddress(event: Event): Promise<void> {
    event.preventDefault();
    const device = this.device();
    const ip = this.ipId();
    if (!device || !ip) return;
    try {
      await this.api.assignIp(device.id, ip);
      this.assignOpen.set(false);
      toast.success(`${this.ipText(ip)} assigned`);
      await this.refresh(true);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async removeAddress(ip: IpOnDevice): Promise<void> {
    const device = this.device();
    if (!device) return;
    try {
      await this.api.removeIp(device.id, ip.id);
      toast.success(`${ip.ip} released`);
      await this.refresh(true);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async confirmDelete(): Promise<void> {
    const device = this.device();
    if (!device) return;
    try {
      await this.api.deleteDevice(device.id);
      toast.success(`${device.name} deleted`);
      await this.router.navigate(['/devices']);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async refresh(withHistory = false): Promise<void> {
    const device = this.device();
    if (!device) return;
    const [fresh, history] = await Promise.all([
      this.api.device(device.id),
      withHistory ? this.api.deviceIpHistory(device.id).catch(() => this.history()) : Promise.resolve(this.history()),
    ]);
    this.device.set(fresh);
    this.history.set(history);
  }

  private async load(): Promise<void> {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    try {
      const [device, tags, subnets, history] = await Promise.all([
        this.api.device(id),
        this.api.tags().catch(() => []),
        this.api.subnets(false).catch(() => ({ items: [], site_order: [] })),
        this.api.deviceIpHistory(id).catch(() => []),
      ]);
      this.device.set(device);
      this.page.detail.set(device.name);
      this.name.set(device.name);
      this.description.set(device.description ?? '');
      this.tags.set(tags);
      this.subnets.set(subnets.items ?? []);
      this.history.set(history);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
