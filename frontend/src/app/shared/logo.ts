import { Component, input } from '@angular/core';

let nextId = 0;

/**
 * The IPAM mark, "Uplink": two rack units with their link lights, and the cable running out of them.
 * The units take the text colour, the cable takes the primary colour, and the lights are cut out of the units
 * (a mask, so they show whatever is behind the mark on any background).
 */
@Component({
  selector: 'app-logo',
  host: { class: 'inline-block shrink-0', '[attr.aria-hidden]': 'label() ? null : "true"' },
  template: `
    <svg viewBox="0 0 48 48" class="block size-full" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null">
      <defs>
        <mask [attr.id]="maskId">
          <rect width="48" height="48" fill="white" />
          <circle cx="12" cy="16" r="1.8" fill="black" />
          <circle cx="12" cy="32" r="1.8" fill="black" />
        </mask>
      </defs>
      <g fill="currentColor" [attr.mask]="'url(#' + maskId + ')'">
        <rect x="6" y="10" width="26" height="12" rx="3" />
        <rect x="6" y="26" width="26" height="12" rx="3" />
      </g>
      <path
        d="M32 16 H38 V32 H32 M38 24 H44"
        fill="none"
        stroke="var(--primary)"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  `,
})
export class Logo {
  /** Set when the mark stands alone; leave empty when a product name sits next to it. */
  readonly label = input('');
  protected readonly maskId = `ipam-logo-mask-${++nextId}`;
}
