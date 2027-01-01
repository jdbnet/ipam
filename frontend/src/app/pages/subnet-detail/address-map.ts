import { Component, computed, input, model } from '@angular/core';
import { provideBrnTooltipGroup } from '@spartan-ng/brain/tooltip';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import type { SubnetIp } from '../../core/models';

const COLUMNS = 16;

type State = 'free' | 'used' | 'dhcp';

const STATE_NAME: Record<State, string> = { free: 'Free', used: 'Used', dhcp: 'DHCP' };

const STYLE: Record<State, string> = {
  free: 'bg-muted text-muted-foreground border-border',
  used: 'bg-primary text-primary-foreground border-primary',
  dhcp: 'bg-primary/15 text-foreground border-primary border-dashed',
};

function stateOf(ip: SubnetIp): State {
  if ((ip.hostname ?? '').toLowerCase() === 'dhcp') return 'dhcp';
  return ip.hostname || ip.device_id ? 'used' : 'free';
}

/**
 * Every address of a subnet as one square, sixteen to a row, so gaps and free runs show at a glance. One tab stop;
 * arrow keys move between squares. Hovering or focusing a square describes its address.
 */
@Component({
  selector: 'app-address-map',
  imports: [HlmTooltipImports],
  // Once one tooltip is open, the next square's opens without the delay.
  providers: [provideBrnTooltipGroup()],
  host: { class: 'flex flex-col gap-3' },
  template: `
    <div class="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      @for (item of legend; track item.label) {
        <span class="flex items-center gap-1.5">
          <span class="size-3 rounded-sm border" [class]="item.style" aria-hidden="true"></span>
          {{ item.label }}
        </span>
      }
    </div>
    <div class="grid max-w-3xl grid-cols-16 gap-0.5 sm:gap-1" role="group" [attr.aria-label]="label()" (keydown)="move($event)">
      @for (cell of cells(); track cell.id; let first = $first) {
        <ng-template #tip>
          <div class="grid max-w-64 gap-0.5 text-left" data-address-tip>
            <span class="flex items-baseline justify-between gap-4">
              <span class="font-mono font-medium">{{ cell.ip }}</span>
              <span class="opacity-70">{{ cell.state }}</span>
            </span>
            @if (cell.hostname) {
              <span class="wrap-anywhere">{{ cell.hostname }}</span>
            }
            @if (cell.device) {
              <span class="wrap-anywhere opacity-70">Device: {{ cell.device }}</span>
            }
            @if (cell.notes) {
              <span class="line-clamp-4 wrap-anywhere opacity-70">{{ cell.notes }}</span>
            }
          </div>
        </ng-template>
        <button
          type="button"
          class="focus-visible:ring-ring aspect-square min-w-0 rounded-sm border text-[0.6rem] tabular-nums outline-none focus-visible:ring-2 sm:aspect-auto sm:h-8 sm:text-xs"
          [class]="cell.style"
          [class.opacity-25]="cell.dimmed"
          [class.ring-2]="cell.id === selected()"
          [class.ring-foreground]="cell.id === selected()"
          [style.grid-column-start]="first ? cell.column : null"
          [tabindex]="cell.id === tabStop() ? 0 : -1"
          [attr.aria-label]="cell.title"
          [attr.aria-pressed]="cell.id === selected()"
          [hlmTooltip]="tip"
          [showDelay]="150"
          (click)="selected.set(cell.id)"
        >
          <span class="hidden sm:inline" aria-hidden="true">{{ cell.octet }}</span>
        </button>
      }
    </div>
  `,
})
export class AddressMap {
  readonly addresses = input.required<SubnetIp[]>();
  /** Addresses matching the current tab and search; the rest are faded. */
  readonly matching = input.required<SubnetIp[]>();
  readonly label = input('Addresses');
  readonly selected = model<number | null>(null);

  readonly legend = [
    { label: STATE_NAME.free, style: STYLE.free },
    { label: STATE_NAME.used, style: STYLE.used },
    { label: STATE_NAME.dhcp, style: STYLE.dhcp },
  ];

  readonly cells = computed(() => {
    const matching = new Set(this.matching().map((ip) => ip.id));
    return this.addresses()
      .map((ip) => {
        const octet = Number(ip.ip.split('.')[3]);
        const state = stateOf(ip);
        const name = state === 'used' ? ip.hostname || ip.device_name || 'used' : state === 'dhcp' ? 'DHCP' : 'free';
        return {
          id: ip.id,
          octet,
          column: (octet % COLUMNS) + 1,
          style: STYLE[state],
          dimmed: !matching.has(ip.id),
          title: `${ip.ip}, ${name}`,
          ip: ip.ip,
          state: STATE_NAME[state],
          // "DHCP" as a hostname only marks the pool, which the state already says.
          hostname: state === 'dhcp' ? '' : (ip.hostname ?? ''),
          device: ip.device_name && ip.device_name !== ip.hostname ? ip.device_name : '',
          notes: ip.notes ?? '',
        };
      })
      .sort((a, b) => a.octet - b.octet);
  });

  readonly tabStop = computed(() => {
    const cells = this.cells();
    return cells.some((cell) => cell.id === this.selected()) ? this.selected() : (cells[0]?.id ?? null);
  });

  move(event: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS, Home: -Infinity, End: Infinity }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll('button')];
    const from = buttons.indexOf(event.target as HTMLButtonElement);
    const to = Math.max(0, Math.min(buttons.length - 1, from + step));
    this.selected.set(this.cells()[to].id);
    buttons[to].focus();
  }
}
