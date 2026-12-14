import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { Api, errorMessage } from '../../core/api';
import { bucketActivityByLocalHour } from '../../core/datetime';
import type { DashboardStats, SubnetOverview } from '../../core/models';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, HlmBadgeImports, HlmCardImports, HlmProgressImports, HlmTableImports],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private readonly api = inject(Api);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly stats = signal<DashboardStats | null>(null);
  readonly overview = signal<SubnetOverview[]>([]);
  readonly activity = signal<{ hour: number; count: number }[]>([]);

  readonly maxActivity = computed(() => Math.max(1, ...this.activity().map((point) => point.count)));

  constructor() {
    void this.load();
  }

  hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  private async load(): Promise<void> {
    try {
      const data = await this.api.dashboard();
      this.stats.set(data.stats);
      this.overview.set(data.subnet_overview ?? []);
      this.activity.set(bucketActivityByLocalHour(data.activity ?? []));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
