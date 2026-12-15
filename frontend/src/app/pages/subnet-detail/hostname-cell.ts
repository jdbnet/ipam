import { Component, computed, input } from '@angular/core';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';

/** Hostname cell: a "DHCP" badge for pool addresses, a muted dash for free ones. */
@Component({
  selector: 'app-hostname-cell',
  imports: [HlmBadgeImports],
  template: `
    @if (dhcp()) {
      <span hlmBadge variant="secondary">DHCP</span>
    } @else if (hostname()) {
      <span>{{ hostname() }}</span>
    } @else {
      <span class="text-subtle">Free</span>
    }
  `,
})
export class HostnameCell {
  readonly hostname = input('');
  readonly dhcp = computed(() => this.hostname().toLowerCase() === 'dhcp');
}
