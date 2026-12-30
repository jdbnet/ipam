import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil, lucidePlus, lucideServer, lucideTag, lucideTrash2 } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { Tag } from '../../core/models';
import { queryParam, queryState } from '../../core/query-state';
import { Session } from '../../core/session';
import { ColorPicker } from '../../shared/color-picker';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { RowMenu, Search, TagChip, type RowAction } from '../../shared/kit';

interface TagRow extends Tag {
  devices: number;
}

const DEFAULT_COLOR = '#0389d6';


/** Device count, linking to the devices list filtered by this tag. */
@Component({
  selector: 'app-tag-devices-cell',
  imports: [RouterLink],
  template: `
    @if (count()) {
      <a
        routerLink="/devices"
        [queryParams]="{ tag: name() }"
        class="hover:text-primary tabular-nums underline-offset-4 hover:underline"
        [attr.aria-label]="count() + ' devices tagged ' + name()"
        >{{ count() }} {{ count() === 1 ? 'device' : 'devices' }}</a
      >
    } @else {
      <span class="text-subtle">None</span>
    }
  `,
})
export class TagDevicesCell {
  readonly name = input.required<string>();
  readonly count = input.required<number>();
}

/** Muted text with a dash when empty. */
@Component({
  selector: 'app-tag-text-cell',
  template: `<span [class]="text() ? 'text-soft' : 'text-subtle'">{{ text() || '—' }}</span>`,
})
export class TagTextCell {
  readonly text = input('');
}

const col = createColumnHelper<DataTableFeatures, TagRow>();

@Component({
  selector: 'app-tags',
  imports: [NgIcon, HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, ColorPicker, Confirm, DataTable, Search],
  providers: [provideIcons({ lucidePlus, lucideTag, lucideServer, lucidePencil, lucideTrash2 })],
  host: { class: 'flex flex-col gap-4' },
  templateUrl: './tags.html',
})
export class Tags {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly tags = signal<Tag[]>([]);
  readonly counts = signal<Record<number, number>>({});
  readonly query = signal('');
  readonly page = signal(1);
  readonly sort = signal('');
  readonly dialogOpen = signal(false);
  readonly editing = signal<Tag | null>(null);
  readonly name = signal('');
  readonly color = signal<string>(DEFAULT_COLOR);
  readonly description = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingDelete = signal<TagRow | null>(null);

  readonly rows = computed<TagRow[]>(() => {
    const counts = this.counts();
    const q = this.query().trim().toLowerCase();
    return this.tags()
      .map((tag) => ({ ...tag, devices: counts[tag.id] ?? 0 }))
      .filter((tag) => !q || tag.name.toLowerCase().includes(q) || (tag.description ?? '').toLowerCase().includes(q));
  });

  readonly validColor = computed(() => /^#[0-9a-f]{6}$/i.test(this.color()));

  readonly columns = computed(() => {
    const canEdit = this.session.can('edit_tag');
    const canDelete = this.session.can('delete_tag');
    return col.columns([
      col.accessor('name', {
        header: 'Tag',
        sortFn: 'alphanumeric',
        cell: ({ row }) => flexRenderComponent(TagChip, { inputs: { name: row.original.name, color: row.original.color } }),
      }),
      col.accessor('description', {
        header: 'Description',
        sortFn: 'text',
        meta: { className: 'w-full' },
        cell: ({ getValue }) => flexRenderComponent(TagTextCell, { inputs: { text: getValue() ?? '' } }),
      }),
      col.accessor('devices', {
        header: 'Devices',
        sortFn: 'basic',
        cell: ({ row }) =>
          flexRenderComponent(TagDevicesCell, { inputs: { name: row.original.name, count: row.original.devices } }),
      }),
      col.display({
        id: 'actions',
        header: () => '',
        enableSorting: false,
        meta: { className: 'w-12' },
        cell: ({ row }) => {
          const tag = row.original;
          const actions: RowAction[] = [
            {
              label: 'View devices',
              icon: 'lucideServer',
              disabled: !tag.devices,
              run: () => void this.router.navigate(['/devices'], { queryParams: { tag: tag.name } }),
            },
          ];
          if (canEdit) actions.push({ label: 'Edit', icon: 'lucidePencil', run: () => this.openEdit(tag) });
          if (canDelete) actions.push({ label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingDelete.set(tag) });
          return flexRenderComponent(RowMenu, { inputs: { actions, label: tag.name } });
        },
      }),
    ]);
  });

  constructor() {
    queryState({
      q: queryParam(this.query, ''),
      sort: queryParam(this.sort, ''),
      page: queryParam(this.page, 1),
    });
    void this.load().then(() => {
      if (this.route.snapshot.queryParamMap.get('new') && this.session.can('add_tag')) this.openCreate();
    });
  }

  openCreate(): void {
    this.editing.set(null);
    this.name.set('');
    this.color.set(DEFAULT_COLOR);
    this.description.set('');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  openEdit(tag: Tag): void {
    this.editing.set(tag);
    this.name.set(tag.name);
    this.color.set(tag.color || DEFAULT_COLOR);
    this.description.set(tag.description || '');
    this.formError.set('');
    this.dialogOpen.set(true);
  }

  setHex(value: string): void {
    const text = value.trim();
    this.color.set(text.startsWith('#') ? text : `#${text}`);
  }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim()) {
      this.formError.set('Name is required.');
      return;
    }
    if (!this.validColor()) {
      this.formError.set('Colour must be a hex value such as #0389d6.');
      return;
    }
    const body = { name: this.name().trim(), color: this.color(), description: this.description().trim() };
    this.saving.set(true);
    try {
      const current = this.editing();
      if (current) await this.api.updateTag(current.id, body);
      else await this.api.createTag(body);
      this.dialogOpen.set(false);
      toast.success(current ? `${body.name} updated` : `${body.name} created`);
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDelete(): Promise<void> {
    const tag = this.pendingDelete();
    if (!tag) return;
    try {
      await this.api.deleteTag(tag.id);
      toast.success(`${tag.name} deleted`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingDelete.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      const [tags, devices] = await Promise.all([
        this.api.tags(),
        this.session.can('view_devices') ? this.api.devices().catch(() => []) : Promise.resolve([]),
      ]);
      const counts: Record<number, number> = {};
      for (const device of devices) for (const tag of device.tags ?? []) counts[tag.id] = (counts[tag.id] ?? 0) + 1;
      this.tags.set(tags);
      this.counts.set(counts);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
