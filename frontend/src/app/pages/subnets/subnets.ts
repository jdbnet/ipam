import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDown,
  lucideArrowLeft,
  lucideArrowRight,
  lucideArrowUp,
  lucideCircleAlert,
  lucideExternalLink,
  lucideMapPin,
  lucideNetwork,
  lucidePencil,
  lucidePlus,
  lucideTrash2,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Subnet } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import {
  ALERT_AT,
  CellLink,
  Count,
  Meter,
  RowMenu,
  type RowAction,
  Search,
  StatCard,
  Status,
  plural,
} from '../../shared/kit';

interface SubnetDraft {
  name: string;
  cidr: string;
  site: string;
  vlan_id: string;
  vlan_description: string;
  vlan_notes: string;
}

const EMPTY_DRAFT: SubnetDraft = { name: '', cidr: '', site: '', vlan_id: '', vlan_description: '', vlan_notes: '' };
const ALL = '__all__';
const UNASSIGNED = 'Unassigned';

const col = createColumnHelper<DataTableFeatures, Subnet>();
const siteOf = (subnet: Subnet) => subnet.site?.trim() || UNASSIGNED;
const freeOf = (subnet: Subnet) => Math.max(0, (subnet.total_ips ?? 0) - (subnet.used_ips ?? 0));

@Component({
  selector: 'app-subnets',
  imports: [
    NgIcon,
    HlmButtonImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmTabsImports,
    HlmTextareaImports,
    Confirm,
    Count,
    DataTable,
    Meter,
    Search,
    StatCard,
    Status,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucideArrowLeft,
      lucideArrowRight,
      lucideNetwork,
      lucideMapPin,
      lucideCircleAlert,
      // Row menu icons: the menu is rendered inside the table, below this injector.
      lucideExternalLink,
      lucidePencil,
      lucideArrowUp,
      lucideArrowDown,
      lucideTrash2,
    }),
  ],
  templateUrl: './subnets.html',
})
export class Subnets {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly all = ALL;
  readonly loading = signal(true);
  readonly items = signal<Subnet[]>([]);
  readonly siteOrder = signal<string[]>([]);
  readonly tab = signal(ALL);
  readonly query = signal('');
  readonly page = signal(1);
  readonly sort = signal('');
  readonly dialogOpen = signal(false);
  readonly editing = signal<Subnet | null>(null);
  readonly draft = signal<SubnetDraft>({ ...EMPTY_DRAFT });
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingDelete = signal<Subnet | null>(null);

  /** Sites in the saved order, then any the order doesn't know yet; each with its subnets in their saved order. */
  readonly groups = computed(() => {
    const items = this.items();
    const sites = [...this.siteOrder()];
    for (const item of items) if (!sites.includes(siteOf(item))) sites.push(siteOf(item));
    return sites
      .map((site) => ({
        site,
        subnets: items
          .filter((item) => siteOf(item) === site)
          .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)),
      }))
      .filter((group) => group.subnets.length > 0);
  });

  readonly sites = computed(() => this.groups().map((group) => group.site));
  readonly siteIndex = computed(() => this.sites().indexOf(this.tab()));

  readonly rows = computed(() => {
    const tab = this.tab();
    const term = this.query().trim().toLowerCase();
    const ordered = this.groups().flatMap((group) => (tab === ALL || group.site === tab ? group.subnets : []));
    if (!term) return ordered;
    return ordered.filter((subnet) =>
      [subnet.name, subnet.cidr, subnet.site, subnet.vlan_id?.toString(), subnet.vlan_description]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term)),
    );
  });

  readonly stats = computed(() => {
    const items = this.items();
    const total = items.reduce((sum, item) => sum + (item.total_ips ?? 0), 0);
    const used = items.reduce((sum, item) => sum + (item.used_ips ?? 0), 0);
    const alerting = items.filter((item) => (item.utilization ?? 0) >= ALERT_AT);
    const busiest = [...items].sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))[0];
    const roomiest = [...items].sort((a, b) => freeOf(b) - freeOf(a))[0];
    return {
      count: items.length,
      sites: this.sites().length,
      total,
      used,
      free: total - used,
      percent: total ? Math.round((used / total) * 1000) / 10 : 0,
      alerting,
      busiest,
      roomiest,
    };
  });

  readonly columns = computed(() => {
    const showSite = this.tab() === ALL;
    this.session.permissions();
    this.groups();
    return col.columns([
      col.accessor('name', {
        header: 'Name',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(CellLink, {
            inputs: {
              link: ['/subnets', row.original.id],
              label: row.original.name,
              hint: row.original.vlan_description ?? '',
            },
          }),
      }),
      col.accessor('cidr', {
        header: 'CIDR',
        sortFn: 'alphanumeric',
        meta: { className: 'font-mono text-soft' },
      }),
      ...(showSite
        ? [col.accessor((row) => siteOf(row), { id: 'site', header: 'Site', sortFn: 'alphanumeric' })]
        : []),
      col.accessor((row) => row.vlan_id ?? null, {
        id: 'vlan',
        header: 'VLAN',
        sortFn: 'basic',
        meta: { className: 'tabular-nums text-soft' },
        cell: ({ getValue }) => (getValue() == null ? '—' : String(getValue())),
      }),
      col.accessor((row) => row.utilization ?? 0, {
        id: 'usage',
        header: 'Usage',
        sortFn: 'basic',
        meta: { className: 'w-56' },
        cell: ({ row }) =>
          flexRenderComponent(Meter, {
            inputs: { value: row.original.utilization ?? 0, label: `${row.original.name} usage` },
          }),
      }),
      col.accessor((row) => freeOf(row), {
        id: 'free',
        header: 'Free',
        sortFn: 'basic',
        meta: { className: 'tabular-nums text-end' },
        cell: ({ getValue }) => getValue().toLocaleString(),
      }),
      col.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        meta: { className: 'w-12' },
        cell: ({ row }) =>
          flexRenderComponent(RowMenu, {
            inputs: { actions: this.actionsFor(row.original), label: row.original.name },
          }),
      }),
    ]);
  });

  constructor() {
    const params = this.route.snapshot.queryParamMap;
    const site = params.get('site');
    if (site) this.tab.set(site);
    void this.load().then(() => {
      if (params.get('new') && this.session.can('add_subnet')) this.openCreate();
      const edit = this.items().find((item) => item.id === Number(params.get('edit')));
      if (edit && this.session.can('edit_subnet')) this.openEdit(edit);
    });
  }

  selectTab(tab: string): void {
    this.tab.set(tab);
    void this.router.navigate([], { queryParams: { site: tab === ALL ? null : tab, new: null, edit: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  openCreate(): void {
    this.editing.set(null);
    const tab = this.tab();
    this.draft.set({ ...EMPTY_DRAFT, site: tab === ALL || tab === UNASSIGNED ? '' : tab });
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(subnet: Subnet): void {
    this.editing.set(subnet);
    this.draft.set({
      name: subnet.name,
      cidr: subnet.cidr,
      site: subnet.site || '',
      vlan_id: subnet.vlan_id ? String(subnet.vlan_id) : '',
      vlan_description: subnet.vlan_description || '',
      vlan_notes: subnet.vlan_notes || '',
    });
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  patchDraft(partial: Partial<SubnetDraft>): void {
    this.draft.update((current) => ({ ...current, ...partial }));
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const draft = this.draft();
    if (!draft.name.trim() || !draft.cidr.trim()) {
      this.formError.set('Name and CIDR are required.');
      return;
    }
    if (draft.vlan_id && !/^\d+$/.test(draft.vlan_id.trim())) {
      this.formError.set('VLAN ID must be a number.');
      return;
    }
    this.saving.set(true);
    this.formError.set('');
    const body: Partial<Subnet> = {
      name: draft.name.trim(),
      cidr: draft.cidr.trim(),
      site: draft.site.trim(),
      vlan_description: draft.vlan_description,
      vlan_notes: draft.vlan_notes,
      vlan_id: draft.vlan_id ? Number(draft.vlan_id) : null,
    };
    try {
      const current = this.editing();
      if (current) await this.api.updateSubnet(current.id, body);
      else await this.api.createSubnet(body);
      this.dialogOpen.set(false);
      toast.success(current ? 'Subnet updated' : 'Subnet created');
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDelete(): Promise<void> {
    const subnet = this.pendingDelete();
    if (!subnet) return;
    try {
      await this.api.deleteSubnet(subnet.id);
      toast.success(`Deleted ${subnet.name}`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  async moveSite(direction: -1 | 1): Promise<void> {
    const order = this.sites();
    const index = this.siteIndex();
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    const next = [...order];
    const [site] = next.splice(index, 1);
    next.splice(target, 0, site);
    await this.persist(next, this.items());
  }

  async moveSubnet(subnet: Subnet, direction: -1 | 1): Promise<void> {
    const group = this.groups().find((item) => item.site === siteOf(subnet));
    if (!group) return;
    const index = group.subnets.findIndex((item) => item.id === subnet.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= group.subnets.length) return;
    const ordered = group.subnets.slice();
    const [moved] = ordered.splice(index, 1);
    ordered.splice(target, 0, moved);
    const next = this.items().map((item) => ({ ...item }));
    for (const [order, entry] of ordered.entries()) {
      const match = next.find((item) => item.id === entry.id);
      if (match) match.sort_order = order;
    }
    await this.persist(this.sites(), next);
  }

  private actionsFor(subnet: Subnet): RowAction[] {
    const group = this.groups().find((item) => item.site === siteOf(subnet));
    const index = group?.subnets.findIndex((item) => item.id === subnet.id) ?? -1;
    const last = (group?.subnets.length ?? 0) - 1;
    const actions: RowAction[] = [
      { label: 'Open', icon: 'lucideExternalLink', run: () => void this.router.navigate(['/subnets', subnet.id]) },
    ];
    if (this.session.can('edit_subnet')) {
      actions.push(
        { label: 'Edit', icon: 'lucidePencil', run: () => this.openEdit(subnet) },
        { label: 'Move up', icon: 'lucideArrowUp', disabled: index <= 0, run: () => void this.moveSubnet(subnet, -1) },
        { label: 'Move down', icon: 'lucideArrowDown', disabled: index >= last, run: () => void this.moveSubnet(subnet, 1) },
      );
    }
    if (this.session.can('delete_subnet')) {
      actions.push({ label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingDelete.set(subnet) });
    }
    return actions;
  }

  private async persist(siteOrder: string[], items: Subnet[]): Promise<void> {
    try {
      await this.api.reorderSubnetsLayout({
        site_order: siteOrder,
        subnets: items.map((item) => ({ id: item.id, site: siteOf(item), sort_order: item.sort_order ?? 0 })),
      });
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.subnets(true);
      this.items.set(data.items ?? []);
      this.siteOrder.set(data.site_order ?? []);
      if (this.tab() !== ALL && !this.sites().includes(this.tab())) this.tab.set(ALL);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  readonly plural = plural;
}
