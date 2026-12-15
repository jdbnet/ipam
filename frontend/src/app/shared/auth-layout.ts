import { Component, inject, input } from '@angular/core';
import { Session } from '../core/session';
import { Logo } from './logo';

type Cell = 'used' | 'free' | 'dhcp' | 'reserved';

/** A fixed, pretend /26 for the side panel: 62 hosts, mostly used, a DHCP pool at the end. */
const CELLS: Cell[] = Array.from({ length: 64 }, (_, i) => {
  if (i === 0 || i === 63) return 'reserved';
  if (i >= 44 && i <= 58) return (i * 7) % 5 === 0 ? 'free' : 'dhcp';
  return (i * 13) % 9 === 0 || (i * 5) % 11 === 0 ? 'free' : 'used';
});

/**
 * shadcn's login-02 frame: the form on the left with the product mark in the corner, a quiet visual panel on the
 * right (an address map, which is what the app is about). The panel hides below lg.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [Logo],
  host: { class: 'bg-background grid min-h-svh lg:grid-cols-2' },
  template: `
    <div class="flex flex-col gap-4 p-6 md:p-10">
      <div class="flex items-center gap-2 font-medium">
        <span class="flex size-7 items-center justify-center overflow-hidden rounded-md" aria-hidden="true">
          @if (session.org().logo) {
            <img [src]="session.org().logo" alt="" class="size-full object-contain" />
          } @else {
            <app-logo class="size-7" />
          }
        </span>
        {{ session.productName() }}
      </div>

      <main class="flex flex-1 items-center justify-center">
        <div class="grid w-full max-w-sm gap-6">
          <div class="grid gap-1.5 text-center">
            <h1 class="text-2xl font-semibold tracking-tight">{{ title() }}</h1>
            @if (description()) {
              <p class="text-muted-foreground text-sm text-balance">{{ description() }}</p>
            }
          </div>
          <ng-content />
        </div>
      </main>

      <p class="text-subtle text-center text-xs lg:text-start">{{ session.version() }}</p>
    </div>

    <aside class="bg-surface relative hidden items-center justify-center overflow-hidden border-s p-10 lg:flex" aria-hidden="true">
      <div class="grid w-full max-w-md gap-8">
        <div class="bg-card grid gap-5 rounded-xl border p-6 shadow-sm">
          <div class="flex items-start justify-between gap-4">
            <div class="grid gap-0.5">
              <span class="text-sm font-medium">Servers</span>
              <span class="text-muted-foreground font-mono text-xs">10.10.0.0/26 · VLAN 10</span>
            </div>
            <span class="text-2xl font-semibold tabular-nums">80<span class="text-muted-foreground text-base">%</span></span>
          </div>
          <div class="grid grid-cols-16 gap-1">
            @for (cell of cells; track $index) {
              <span class="aspect-square rounded-[3px]" [class]="tone[cell]"></span>
            }
          </div>
          <div class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span class="flex items-center gap-1.5"><span class="bg-primary size-2 rounded-full"></span> Assigned</span>
            <span class="flex items-center gap-1.5"><span class="bg-warning size-2 rounded-full"></span> DHCP pool</span>
            <span class="flex items-center gap-1.5"><span class="bg-muted-foreground/25 size-2 rounded-full"></span> Free</span>
          </div>
        </div>
        <div class="grid gap-2">
          <p class="text-xl font-semibold tracking-tight">Every address, accounted for.</p>
          <p class="text-muted-foreground text-sm">
            Subnets, DHCP pools, devices and racks in one place, with an audit trail for every change.
          </p>
        </div>
      </div>
    </aside>
  `,
})
export class AuthLayout {
  readonly session = inject(Session);
  readonly title = input.required<string>();
  readonly description = input('');
  readonly cells = CELLS;
  readonly tone: Record<Cell, string> = {
    used: 'bg-primary',
    dhcp: 'bg-warning/80',
    free: 'bg-muted-foreground/15',
    reserved: 'bg-muted-foreground/40',
  };
}
