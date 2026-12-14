import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Subnet, SubnetIp } from '../../core/models';
import { Session } from '../../core/session';
import { NoteField, RowActions, TableLabel, TableLink, TableText } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { FieldValues } from '../../shared/field-values';

const ipColumnHelper = createColumnHelper<DataTableFeatures, SubnetIp>();

@Component({
  selector: 'app-subnet-detail',
  imports: [
    RouterLink,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    DataTable,
    FieldValues,
  ],
  templateUrl: './subnet-detail.html',
})
export class SubnetDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly subnet = signal<Subnet | null>(null);
  readonly notes = signal<Record<number, string>>({});
  readonly dhcpOpen = signal(false);
  readonly dhcp = signal({ start_ip: '', end_ip: '', excluded_ips: '' });
  readonly dhcpError = signal('');
  readonly historyOpen = signal(false);
  readonly historyIp = signal('');
  readonly history = signal<{ timestamp?: string; action?: string; details?: string }[]>([]);

  readonly addresses = computed(() => this.subnet()?.ip_addresses ?? []);

  readonly columns = computed(() => {
    const notes = this.notes();
    return ipColumnHelper.columns([
      ipColumnHelper.accessor('ip', {
        header: 'Address',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(TableText, { inputs: { text: getValue(), mono: true } }),
      }),
      ipColumnHelper.accessor('hostname', {
        header: 'Hostname',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(TableLabel, {
            inputs: {
              text: this.isDhcp(row.original.hostname) ? '' : (row.original.hostname ?? ''),
              badge: this.isDhcp(row.original.hostname) ? 'DHCP' : '',
            },
          }),
      }),
      ipColumnHelper.accessor('device_name', {
        header: 'Device',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          row.original.device_id
            ? flexRenderComponent(TableLink, {
                inputs: { link: ['/devices', row.original.device_id], label: row.original.device_name ?? '' },
              })
            : '',
      }),
      ipColumnHelper.display({
        id: 'notes',
        header: 'Notes',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(NoteField, {
            inputs: {
              id: row.original.id,
              address: row.original.ip,
              value: notes[row.original.id] ?? '',
              edit: (id: number, value: string) => this.setNote(id, value),
              save: (id: number) => void this.saveNotes(id),
            },
          }),
      }),
      ipColumnHelper.display({
        id: 'history',
        header: 'History',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(RowActions, {
            inputs: { actions: [{ label: 'History', variant: 'ghost' as const, run: () => void this.openHistory(row.original.ip) }] },
          }),
      }),
    ]);
  });

  constructor() {
    void this.load();
  }

  exportUrl(): string {
    const subnet = this.subnet();
    return subnet ? this.api.subnetExportUrl(subnet.id) : '';
  }

  isDhcp(hostname?: string): boolean {
    return (hostname ?? '').toLowerCase() === 'dhcp';
  }

  setNote(ipId: number, value: string): void {
    this.notes.update((current) => ({ ...current, [ipId]: value }));
  }

  async saveNotes(ipId: number): Promise<void> {
    try {
      await this.api.patchIpNotes(ipId, this.notes()[ipId] ?? '');
      toast.success('Notes saved');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async openDhcp(): Promise<void> {
    const subnet = this.subnet();
    if (!subnet) return;
    this.dhcpError.set('');
    this.dhcpOpen.set(true);
    try {
      const data = await this.api.getDhcp(subnet.id);
      const pool = data.pools?.[0];
      this.dhcp.set({
        start_ip: pool?.start_ip ?? '',
        end_ip: pool?.end_ip ?? '',
        excluded_ips: pool?.excluded_ips ?? '',
      });
    } catch (err) {
      this.dhcpError.set(errorMessage(err));
    }
  }

  async saveDhcp(event: Event): Promise<void> {
    event.preventDefault();
    const subnet = this.subnet();
    if (!subnet) return;
    this.dhcpError.set('');
    try {
      await this.api.setDhcp(subnet.id, this.dhcp());
      this.dhcpOpen.set(false);
      toast.success('DHCP pool saved');
      await this.load();
    } catch (err) {
      this.dhcpError.set(errorMessage(err));
    }
  }

  async openHistory(ip: string): Promise<void> {
    this.historyIp.set(ip);
    this.historyOpen.set(true);
    try {
      this.history.set(await this.api.ipHistory(ip));
    } catch (err) {
      this.history.set([]);
      this.error.set(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    try {
      const subnet = await this.api.subnet(id);
      this.subnet.set(subnet);
      const notes: Record<number, string> = {};
      for (const ip of subnet.ip_addresses ?? []) notes[ip.id] = ip.notes ?? '';
      this.notes.set(notes);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
