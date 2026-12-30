import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideDownload,
  lucideExternalLink,
  lucideGauge,
  lucideMapPin,
  lucidePencil,
  lucidePlus,
  lucideRuler,
  lucideTrash2,
  lucideWarehouse,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { Api, errorMessage } from '../../core/api';
import type { Rack } from '../../core/models';
import { queryParam, queryState } from '../../core/query-state';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { Count, Empty, Meter, RowMenu, Search, StatCard, Status, plural, usageTone, type RowAction } from '../../shared/kit';

@Component({
  selector: 'app-racks',
  imports: [
    RouterLink,
    NgIcon,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmTabsImports,
    Confirm,
    Count,
    Empty,
    Meter,
    RowMenu,
    Search,
    StatCard,
    Status,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucideWarehouse,
      lucideRuler,
      lucideGauge,
      lucideMapPin,
      lucideExternalLink,
      lucidePencil,
      lucideDownload,
      lucideTrash2,
    }),
  ],
  templateUrl: './racks.html',
})
export class Racks {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly racks = signal<Rack[]>([]);
  readonly site = signal('all');
  readonly query = signal('');
  readonly dialogOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly name = signal('');
  readonly siteName = signal('');
  readonly height = signal('42');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingDelete = signal<Rack | null>(null);

  readonly sites = computed(() => {
    const counts = new Map<string, number>();
    for (const rack of this.racks()) counts.set(rack.site || 'Unassigned', (counts.get(rack.site || 'Unassigned') ?? 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly visible = computed(() => {
    const site = this.site();
    const query = this.query().trim().toLowerCase();
    return this.racks()
      .filter((rack) => site === 'all' || (rack.site || 'Unassigned') === site)
      .filter((rack) => !query || rack.name.toLowerCase().includes(query) || rack.site.toLowerCase().includes(query))
      .sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  });

  readonly capacity = computed(() => this.racks().reduce((sum, rack) => sum + rack.height_u, 0));
  readonly used = computed(() => this.racks().reduce((sum, rack) => sum + (rack.used_u ?? 0), 0));
  readonly usedPercent = computed(() => (this.capacity() ? Math.round((this.used() / this.capacity()) * 1000) / 10 : 0));
  readonly fullest = computed(() =>
    this.racks().reduce<Rack | null>((top, rack) => ((rack.percent_full ?? 0) > (top?.percent_full ?? -1) ? rack : top), null),
  );
  readonly busiestSite = computed(() => this.sites().reduce<{ name: string; count: number } | null>((top, site) => (site.count > (top?.count ?? 0) ? site : top), null));

  readonly plural = plural;
  readonly tone = usageTone;

  constructor() {
    queryState({
      site: queryParam(this.site, 'all'),
      q: queryParam(this.query, ''),
    });
    void this.load();
    if (this.route.snapshot.queryParamMap.get('new') && this.session.can('add_rack')) {
      this.openCreate();
      void this.router.navigate([], { queryParams: { new: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  menu(rack: Rack): RowAction[] {
    const actions: RowAction[] = [{ label: 'Open', icon: 'lucideExternalLink', run: () => void this.router.navigate(['/racks', rack.id]) }];
    if (this.session.can('add_rack')) actions.push({ label: 'Edit', icon: 'lucidePencil', run: () => this.openEdit(rack) });
    if (this.session.can('export_rack_csv')) {
      actions.push({ label: 'Export CSV', icon: 'lucideDownload', run: () => window.location.assign(this.api.rackExportUrl(rack.id)) });
    }
    if (this.session.can('delete_rack')) {
      actions.push({ label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingDelete.set(rack) });
    }
    return actions;
  }

  openCreate(): void {
    this.editingId.set(null);
    this.name.set('');
    this.siteName.set(this.site() !== 'all' ? this.site() : '');
    this.height.set('42');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(rack: Rack): void {
    this.editingId.set(rack.id);
    this.name.set(rack.name);
    this.siteName.set(rack.site);
    this.height.set(String(rack.height_u));
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const height = Number(this.height());
    if (!this.name().trim() || !this.siteName().trim() || !Number.isFinite(height) || height < 1) {
      this.formError.set('Name, site, and a height of at least 1U are required.');
      return;
    }
    const body = { name: this.name().trim(), site: this.siteName().trim(), height_u: height };
    this.saving.set(true);
    try {
      const id = this.editingId();
      if (id) await this.api.updateRack(id, body);
      else await this.api.createRack(body);
      this.dialogOpen.set(false);
      toast.success(id ? 'Rack updated' : 'Rack created');
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDelete(): Promise<void> {
    const rack = this.pendingDelete();
    if (!rack) return;
    try {
      await this.api.deleteRack(rack.id);
      toast.success(`${rack.name} deleted`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  private async load(): Promise<void> {
    try {
      this.racks.set(await this.api.racks());
      if (this.site() !== 'all' && !this.sites().some((site) => site.name === this.site())) this.site.set('all');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
