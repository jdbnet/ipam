import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { CopyButton } from '../../shared/copy-button';

/** Hostname cell: a "DHCP" badge for pool addresses, a muted dash for free ones, a device link when one is attached. */
@Component({
  selector: 'app-hostname-cell',
  imports: [RouterLink, HlmBadgeImports, CopyButton],
  template: `
    @if (dhcp()) {
      <span hlmBadge variant="secondary">DHCP</span>
    } @else if (hostname() && deviceId()) {
      <a [routerLink]="['/devices', deviceId()]" class="hover:text-primary font-medium underline-offset-4 hover:underline">{{ hostname() }}</a>
    } @else if (hostname()) {
      <span>{{ hostname() }}</span>
    } @else {
      <span class="text-subtle">Free</span>
    }
    @if (hostname() && !dhcp()) {
      <app-copy class="ms-1 align-middle" [text]="hostname()" />
    }
  `,
})
export class HostnameCell {
  readonly hostname = input('');
  readonly deviceId = input<number | null>(null);
  readonly dhcp = computed(() => this.hostname().toLowerCase() === 'dhcp');
}
