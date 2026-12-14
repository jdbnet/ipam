import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { Api, errorMessage } from '../../core/api';
import type { Subnet } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';

interface SubnetDraft {
  name: string;
  cidr: string;
  site: string;
  vlan_id: string;
  vlan_description: string;
  vlan_notes: string;
}

const EMPTY_DRAFT: SubnetDraft = {
  name: '',
  cidr: '',
  site: '',
  vlan_id: '',
  vlan_description: '',
  vlan_notes: '',
};

@Component({
  selector: 'app-subnets',
  imports: [
    RouterLink,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmProgressImports,
    HlmTextareaImports,
    Confirm,
  ],
  templateUrl: './subnets.html',
})
export class Subnets {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly items = signal<Subnet[]>([]);
  readonly siteOrder = signal<string[]>([]);
  readonly dialogOpen = signal(false);
  readonly editing = signal<Subnet | null>(null);
  readonly draft = signal<SubnetDraft>({ ...EMPTY_DRAFT });
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingDelete = signal<Subnet | null>(null);

  readonly groups = computed(() => {
    const items = this.items();
    const known = new Set(this.siteOrder());
    const sites = [...this.siteOrder()];
    for (const item of items) {
      const site = item.site?.trim() || 'Unassigned';
      if (!known.has(site)) {
        known.add(site);
        sites.push(site);
      }
    }
    return sites.map((site) => ({
      site,
      subnets: items
        .filter((item) => (item.site?.trim() || 'Unassigned') === site)
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)),
    }));
  });

  constructor() {
    void this.load();
  }

  openCreate(): void {
    this.editing.set(null);
    this.draft.set({ ...EMPTY_DRAFT });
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

  askDelete(subnet: Subnet): void {
    this.pendingDelete.set(subnet);
  }

  async confirmDelete(): Promise<void> {
    const subnet = this.pendingDelete();
    if (!subnet) return;
    try {
      await this.api.deleteSubnet(subnet.id);
      toast.success('Subnet deleted');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  async moveSite(index: number, direction: -1 | 1): Promise<void> {
    const groups = this.groups();
    const target = index + direction;
    if (target < 0 || target >= groups.length) return;
    const order = groups.map((group) => group.site);
    const [site] = order.splice(index, 1);
    order.splice(target, 0, site);
    await this.persist(order, this.items());
  }

  async moveSubnet(site: string, index: number, direction: -1 | 1): Promise<void> {
    const group = this.groups().find((item) => item.site === site);
    if (!group) return;
    const target = index + direction;
    if (target < 0 || target >= group.subnets.length) return;
    const next = this.items().map((item) => ({ ...item }));
    const ordered = group.subnets.slice();
    const [moved] = ordered.splice(index, 1);
    ordered.splice(target, 0, moved);
    for (const [order, subnet] of ordered.entries()) {
      const match = next.find((item) => item.id === subnet.id);
      if (match) match.sort_order = order;
    }
    await this.persist(this.groups().map((item) => item.site), next);
  }

  private async persist(siteOrder: string[], items: Subnet[]): Promise<void> {
    try {
      await this.api.reorderSubnetsLayout({
        site_order: siteOrder,
        subnets: items.map((item) => ({
          id: item.id,
          site: item.site?.trim() || 'Unassigned',
          sort_order: item.sort_order ?? 0,
        })),
      });
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      const data = await this.api.subnets(true);
      this.items.set(data.items ?? []);
      this.siteOrder.set(data.site_order ?? []);
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
