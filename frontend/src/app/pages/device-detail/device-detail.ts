import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { formatLocalTime } from '../../core/datetime';
import type { Device, IpOnDevice, Subnet, Tag } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { RowActions, TableLink, TableText } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { FieldValues } from '../../shared/field-values';

const addressColumnHelper = createColumnHelper<DataTableFeatures, IpOnDevice>();

@Component({
  selector: 'app-device-detail',
  imports: [
    RouterLink,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmTextareaImports,
    DataTable,
    Confirm,
    FieldValues,
  ],
  templateUrl: './device-detail.html',
})
export class DeviceDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly device = signal<Device | null>(null);
  readonly tags = signal<Tag[]>([]);
  readonly subnets = signal<Subnet[]>([]);
  readonly name = signal('');
  readonly description = signal('');
  readonly assignOpen = signal(false);
  readonly subnetId = signal('');
  readonly ipId = signal('');
  readonly available = signal<{ id: number; ip: string }[]>([]);
  readonly history = signal<{ ip?: string; hostname?: string; timestamp?: string; action?: string }[]>([]);
  readonly deleteOpen = signal(false);
  readonly formatTime = formatLocalTime;

  readonly addresses = computed(() => this.device()?.ip_addresses ?? []);

  readonly addressColumns = computed(() => {
    this.session.permissions();
    const canRemove = this.session.can('remove_device_ip') || this.session.can('edit_device');
    return addressColumnHelper.columns([
      addressColumnHelper.accessor('ip', {
        header: 'Address',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(TableText, { inputs: { text: getValue(), mono: true } }),
      }),
      addressColumnHelper.accessor('subnet_name', {
        header: 'Subnet',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          row.original.subnet_id
            ? flexRenderComponent(TableLink, {
                inputs: { link: ['/subnets', row.original.subnet_id], label: row.original.subnet_name ?? '' },
              })
            : '',
      }),
      addressColumnHelper.accessor('site', { header: 'Site', sortFn: 'alphanumeric' }),
      addressColumnHelper.display({
        id: 'remove',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(RowActions, {
            inputs: {
              actions: canRemove ? [{ label: 'Remove', variant: 'ghost' as const, run: () => void this.removeAddress(row.original.id) }] : [],
            },
          }),
      }),
    ]);
  });

  constructor() {
    void this.load();
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const device = this.device();
    if (!device) return;
    try {
      const updated = await this.api.updateDevice(device.id, {
        name: this.name().trim(),
        description: this.description().trim(),
      });
      this.device.set({ ...device, ...updated });
      toast.success('Device saved');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async assignTag(tagId: string): Promise<void> {
    const device = this.device();
    if (!device || !tagId) return;
    await this.api.assignTag(device.id, Number(tagId));
    this.device.set(await this.api.device(device.id));
  }

  async removeTag(tagId: number): Promise<void> {
    const device = this.device();
    if (!device) return;
    await this.api.removeTag(device.id, tagId);
    this.device.set(await this.api.device(device.id));
  }

  async onSubnetChange(id: string): Promise<void> {
    this.subnetId.set(id);
    this.available.set(id ? await this.api.availableIps(Number(id)) : []);
  }

  async assignAddress(event: Event): Promise<void> {
    event.preventDefault();
    const device = this.device();
    if (!device || !this.ipId()) return;
    try {
      await this.api.assignIp(device.id, Number(this.ipId()));
      this.assignOpen.set(false);
      this.device.set(await this.api.device(device.id));
      toast.success('Address assigned');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async removeAddress(ipId: number): Promise<void> {
    const device = this.device();
    if (!device) return;
    await this.api.removeIp(device.id, ipId);
    this.device.set(await this.api.device(device.id));
  }

  async confirmDelete(): Promise<void> {
    const device = this.device();
    if (!device) return;
    await this.api.deleteDevice(device.id);
    await this.router.navigate(['/devices']);
  }

  private async load(): Promise<void> {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    try {
      const [device, tags, subnets, history] = await Promise.all([
        this.api.device(id),
        this.api.tags(),
        this.api.subnets(false),
        this.api.deviceIpHistory(id).catch(() => []),
      ]);
      this.device.set(device);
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
