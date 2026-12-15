import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { Api, errorMessage } from '../../core/api';
import type { Rack, RackDevice } from '../../core/models';
import { Session } from '../../core/session';

@Component({
  selector: 'app-rack-detail',
  imports: [RouterLink, HlmButtonImports, HlmCardImports, HlmFieldImports, HlmInputImports, HlmTabsImports],
  templateUrl: './rack-detail.html',
})
export class RackDetail {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly rack = signal<Rack | null>(null);
  readonly side = signal('front');
  readonly position = signal('1');
  readonly deviceId = signal('');
  readonly nonnetName = signal('');

  readonly units = computed(() => {
    const rack = this.rack();
    if (!rack) return [];
    const rows: { u: number; front?: RackDevice; back?: RackDevice }[] = [];
    for (let u = rack.height_u; u >= 1; u -= 1) {
      rows.push({
        u,
        front: rack.devices?.find((device) => device.position_u === u && device.side === 'front'),
        back: rack.devices?.find((device) => device.position_u === u && device.side === 'back'),
      });
    }
    return rows;
  });

  constructor() {
    void this.load();
  }

  exportUrl(): string {
    const rack = this.rack();
    return rack ? this.api.rackExportUrl(rack.id) : '';
  }

  label(device?: RackDevice): string {
    return device?.device_name || device?.nonnet_device_name || '';
  }

  async addDevice(event: Event): Promise<void> {
    event.preventDefault();
    const rack = this.rack();
    if (!rack || !this.deviceId()) return;
    try {
      await this.api.addRackDevice(rack.id, {
        position_u: Number(this.position()),
        side: this.side(),
        device_id: Number(this.deviceId()),
      });
      toast.success('Device added');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async addNonnet(event: Event): Promise<void> {
    event.preventDefault();
    const rack = this.rack();
    if (!rack || !this.nonnetName().trim()) return;
    try {
      await this.api.addRackDevice(rack.id, {
        position_u: Number(this.position()),
        side: this.side(),
        nonnet_device_name: this.nonnetName().trim(),
      });
      this.nonnetName.set('');
      toast.success('Device added');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async remove(id: number): Promise<void> {
    const rack = this.rack();
    if (!rack) return;
    await this.api.removeRackDevice(rack.id, id);
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      this.rack.set(await this.api.rack(Number(this.route.snapshot.paramMap.get('id'))));
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
