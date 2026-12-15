import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDownToLine,
  lucideArrowUpToLine,
  lucideDownload,
  lucideExternalLink,
  lucideGauge,
  lucideMapPin,
  lucidePlus,
  lucideRuler,
  lucideSquareDashed,
  lucideTrash2,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { Api, errorMessage } from '../../core/api';
import type { Rack, RackDevice } from '../../core/models';
import { PageTitle } from '../../core/page';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { Meter, RowMenu, StatCard, Status, usageTone, type RowAction } from '../../shared/kit';

type Side = 'front' | 'back';

/** One line of an elevation: a mounted device, or a run of empty units (collapsed when it is long). */
type Slot =
  | { kind: 'device'; u: number; device: RackDevice }
  | { kind: 'empty'; top: number; bottom: number };

@Component({
  selector: 'app-rack-detail',
  imports: [
    RouterLink,
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmTabsImports,
    Confirm,
    Meter,
    RowMenu,
    StatCard,
    Status,
  ],
  providers: [
    provideIcons({
      lucideDownload,
      lucidePlus,
      lucideMapPin,
      lucideRuler,
      lucideGauge,
      lucideArrowUpToLine,
      lucideArrowDownToLine,
      lucideSquareDashed,
      lucideExternalLink,
      lucideTrash2,
    }),
  ],
  templateUrl: './rack-detail.html',
})
export class RackDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly title = inject(PageTitle);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly rack = signal<Rack | null>(null);

  readonly addOpen = signal(false);
  readonly mode = signal<'networked' | 'nonnet'>('networked');
  readonly side = signal<Side>('front');
  readonly position = signal('1');
  readonly deviceId = signal<number | null>(null);
  readonly nonnetName = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly pendingRemove = signal<RackDevice | null>(null);

  readonly sides: { value: Side; label: string }[] = [
    { value: 'front', label: 'Front' },
    { value: 'back', label: 'Back' },
  ];
  readonly sideToString = (value: Side) => (value === 'back' ? 'Back' : 'Front');
  readonly deviceToString = (id: number | null) => this.rack()?.site_devices?.find((device) => device.id === id)?.name ?? '';

  readonly devices = computed(() => this.rack()?.devices ?? []);
  readonly frontUsed = computed(() => this.devices().filter((device) => device.side === 'front').length);
  readonly backUsed = computed(() => this.devices().filter((device) => device.side === 'back').length);
  readonly usedU = computed(() => new Set(this.devices().map((device) => device.position_u)).size);
  readonly freeU = computed(() => (this.rack()?.height_u ?? 0) - this.usedU());
  readonly percent = computed(() => {
    const height = this.rack()?.height_u ?? 0;
    return height ? Math.round((this.usedU() / height) * 100) : 0;
  });
  readonly networked = computed(() => this.devices().filter((device) => device.device_id).length);

  readonly front = computed(() => this.elevation('front'));
  readonly back = computed(() => this.elevation('back'));
  readonly canAdd = computed(
    () => this.session.can('add_device_to_rack') || this.session.can('add_nonnet_device_to_rack'),
  );
  readonly tone = usageTone;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.title.detail.set(''));
    void this.load();
  }

  exportUrl(): string {
    const rack = this.rack();
    return rack ? this.api.rackExportUrl(rack.id) : '';
  }

  label(device: RackDevice): string {
    return device.device_name || device.nonnet_device_name || 'Unnamed';
  }

  menu(device: RackDevice): RowAction[] {
    const actions: RowAction[] = [];
    if (device.device_id) {
      actions.push({ label: 'Open device', icon: 'lucideExternalLink', run: () => void this.router.navigate(['/devices', device.device_id]) });
    }
    if (this.session.can('remove_device_from_rack')) {
      actions.push({ label: 'Remove from rack', icon: 'lucideTrash2', destructive: true, run: () => this.pendingRemove.set(device) });
    }
    return actions;
  }

  openAdd(side: Side = 'front', position?: number): void {
    const rack = this.rack();
    if (!rack) return;
    this.side.set(side);
    this.position.set(String(position ?? this.firstFree(side) ?? 1));
    this.deviceId.set(null);
    this.nonnetName.set('');
    this.formError.set('');
    this.mode.set(this.session.can('add_device_to_rack') ? 'networked' : 'nonnet');
    this.addOpen.set(true);
  }

  async add(event: Event): Promise<void> {
    event.preventDefault();
    const rack = this.rack();
    if (!rack) return;
    const position = Number(this.position());
    if (!Number.isInteger(position) || position < 1 || position > rack.height_u) {
      this.formError.set(`Position must be between 1 and ${rack.height_u}.`);
      return;
    }
    const networked = this.mode() === 'networked';
    if (networked && !this.deviceId()) {
      this.formError.set('Choose a device.');
      return;
    }
    if (!networked && !this.nonnetName().trim()) {
      this.formError.set('Enter a name.');
      return;
    }
    this.saving.set(true);
    this.formError.set('');
    try {
      await this.api.addRackDevice(rack.id, {
        position_u: position,
        side: this.side(),
        ...(networked ? { device_id: this.deviceId()! } : { nonnet_device_name: this.nonnetName().trim() }),
      });
      this.addOpen.set(false);
      toast.success(`Added at U${position} (${this.side()})`);
      await this.load();
    } catch (err) {
      this.formError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmRemove(): Promise<void> {
    const rack = this.rack();
    const device = this.pendingRemove();
    if (!rack || !device) return;
    try {
      await this.api.removeRackDevice(rack.id, device.id);
      toast.success(`${this.label(device)} removed from U${device.position_u}`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingRemove.set(null);
    }
  }

  private firstFree(side: Side): number | null {
    const rack = this.rack();
    if (!rack) return null;
    const taken = new Set(this.devices().filter((device) => device.side === side).map((device) => device.position_u));
    for (let u = rack.height_u; u >= 1; u -= 1) if (!taken.has(u)) return u;
    return null;
  }

  private elevation(side: Side): Slot[] {
    const rack = this.rack();
    if (!rack) return [];
    const bySlot = new Map(this.devices().filter((device) => device.side === side).map((device) => [device.position_u, device]));
    const slots: Slot[] = [];
    let runTop: number | null = null;
    const closeRun = (bottom: number) => {
      if (runTop === null) return;
      // Short gaps stay as single rows so the rack still reads as a rack; long ones collapse into one line.
      if (runTop - bottom + 1 <= 2) for (let u = runTop; u >= bottom; u -= 1) slots.push({ kind: 'empty', top: u, bottom: u });
      else slots.push({ kind: 'empty', top: runTop, bottom });
      runTop = null;
    };
    for (let u = rack.height_u; u >= 1; u -= 1) {
      const device = bySlot.get(u);
      if (device) {
        closeRun(u + 1);
        slots.push({ kind: 'device', u, device });
      } else if (runTop === null) {
        runTop = u;
      }
    }
    closeRun(1);
    return slots;
  }

  private async load(): Promise<void> {
    try {
      const rack = await this.api.rack(Number(this.route.snapshot.paramMap.get('id')));
      this.rack.set(rack);
      this.title.detail.set(rack.name);
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
