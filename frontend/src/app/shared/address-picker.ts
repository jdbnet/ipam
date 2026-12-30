import { Component, computed, inject, input, model, signal, type OnInit } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideNetwork } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { Api, errorMessage } from '../core/api';
import type { Subnet } from '../core/models';

export interface FreeAddress {
  id: number;
  ip: string;
}

/**
 * Picks a free address: search for a subnet, and the next free address in it is already chosen.
 * Create it afresh each time (inside a dialog), since it reads its starting values once.
 */
@Component({
  selector: 'app-address-picker',
  imports: [NgIcon, HlmButtonImports, HlmCommandImports, HlmFieldImports, HlmSelectImports],
  providers: [provideIcons({ lucideNetwork })],
  host: { class: 'grid gap-4' },
  template: `
    @if (subnet(); as subnet) {
      <div class="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
        <span class="grid min-w-0 text-sm">
          <span class="truncate font-medium">{{ subnet.name }}</span>
          <span class="text-muted-foreground truncate text-xs">
            <span class="font-mono">{{ subnet.cidr }}</span> · {{ subnet.site || 'Unassigned' }}
          </span>
        </span>
        @if (subnets().length > 1) {
          <button hlmBtn variant="ghost" size="sm" type="button" (click)="clear()">Change</button>
        }
      </div>
      <div hlmField>
        <label hlmFieldLabel for="picker-address">Address</label>
        <hlm-select [value]="value()?.id ?? null" (valueChange)="pick($any($event))" [itemToString]="ipText">
          <hlm-select-trigger buttonId="picker-address" class="w-full font-mono">
            <hlm-select-value [placeholder]="loading() ? 'Loading…' : 'Subnet is full'" />
          </hlm-select-trigger>
          <hlm-select-content *hlmSelectPortal class="max-h-72">
            <hlm-select-group>
              @for (address of available(); track address.id) {
                <hlm-select-item [value]="address.id"><span class="font-mono">{{ address.ip }}</span></hlm-select-item>
              }
            </hlm-select-group>
          </hlm-select-content>
        </hlm-select>
        @if (!loading()) {
          <p hlmFieldDescription>{{ available().length }} free {{ available().length === 1 ? 'address' : 'addresses' }}.</p>
        }
      </div>
    } @else {
      <div hlmCommand class="rounded-lg border" [filter]="matches">
        <hlm-command-input placeholder="Search subnets by name, CIDR or site" />
        <hlm-command-list class="max-h-52">
          <p *hlmCommandEmptyState hlmCommandEmpty>No subnets match</p>
          <hlm-command-group>
            @for (option of subnets(); track option.id) {
              <button hlmCommandItem type="button" [value]="searchText(option)" (selected)="choose(option.id)">
                <ng-icon name="lucideNetwork" aria-hidden="true" />
                <span class="truncate">{{ option.name }}</span>
                <span class="text-muted-foreground font-mono text-xs">{{ option.cidr }}</span>
                <span hlmCommandShortcut>{{ option.site || 'Unassigned' }} · {{ free(option) }} free</span>
              </button>
            }
          </hlm-command-group>
        </hlm-command-list>
      </div>
    }
    @if (error()) {
      <p hlmFieldError>{{ error() }}</p>
    }
  `,
})
export class AddressPicker implements OnInit {
  private readonly api = inject(Api);

  /** Loaded with utilisation, so the free counts show. */
  readonly subnets = input.required<Subnet[]>();
  readonly startSubnet = input<number | null>(null);
  /** An address to preselect instead of the first free one. */
  readonly startIp = input('');
  readonly value = model<FreeAddress | null>(null);

  readonly subnetId = signal<number | null>(null);
  readonly available = signal<FreeAddress[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly subnet = computed(() => this.subnets().find((item) => item.id === this.subnetId()) ?? null);

  readonly ipText = (id: number | null) => this.available().find((item) => item.id === id)?.ip ?? '';
  readonly matches = (value: string, search: string) => value.toLowerCase().includes(search.trim().toLowerCase());

  ngOnInit(): void {
    this.value.set(null);
    const only = this.subnets().length === 1 ? this.subnets()[0].id : null;
    const start = this.startSubnet() ?? only;
    if (start) void this.choose(start, this.startIp());
  }

  searchText(subnet: Subnet): string {
    return `${subnet.name} ${subnet.cidr} ${subnet.site || 'Unassigned'}`;
  }

  free(subnet: Subnet): number {
    return Math.max(0, (subnet.total_ips ?? 0) - (subnet.used_ips ?? 0));
  }

  pick(id: number | null): void {
    this.value.set(this.available().find((item) => item.id === id) ?? null);
  }

  clear(): void {
    this.subnetId.set(null);
    this.available.set([]);
    this.value.set(null);
    this.error.set('');
  }

  async choose(id: number, preferred = ''): Promise<void> {
    this.clear();
    this.subnetId.set(id);
    this.loading.set(true);
    try {
      const available = await this.api.availableIps(id);
      if (this.subnetId() !== id) return;
      this.available.set(available);
      this.value.set(available.find((item) => item.ip === preferred) ?? available[0] ?? null);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
