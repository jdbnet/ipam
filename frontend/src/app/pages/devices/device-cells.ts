import { Component, input } from '@angular/core';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import type { Tag } from '../../core/models';
import { CopyButton } from '../../shared/copy-button';
import { TagChip } from '../../shared/kit';

/** A row (or header) selection checkbox for the devices table. */
@Component({
  selector: 'app-select-cell',
  imports: [HlmCheckboxImports],
  host: { class: 'flex items-center' },
  template: `
    <hlm-checkbox
      [aria-label]="label()"
      [checked]="checked()"
      [indeterminate]="indeterminate()"
      (checkedChange)="changed()($event)"
    />
  `,
})
export class SelectCell {
  readonly label = input.required<string>();
  readonly checked = input(false);
  readonly indeterminate = input(false);
  readonly changed = input.required<(checked: boolean) => void>();
}

/** First address in mono, then "+n" for the rest. */
@Component({
  selector: 'app-addresses-cell',
  imports: [CopyButton],
  template: `
    @if (addresses().length) {
      <span class="font-mono text-sm">{{ addresses()[0] }}</span>
      <app-copy class="ms-1 align-middle" [text]="addresses()[0]" />
      @if (addresses().length > 1) {
        <span class="text-subtle ms-1.5 text-xs tabular-nums" [title]="addresses().slice(1).join(', ')">+{{ addresses().length - 1 }}</span>
      }
    } @else {
      <span class="text-subtle text-sm">No address</span>
    }
  `,
})
export class AddressesCell {
  readonly addresses = input.required<string[]>();
}

/** Subnet name over its site. */
@Component({
  selector: 'app-subnet-cell',
  template: `
    @if (name()) {
      <span class="block text-sm">{{ name() }}</span>
      <span class="text-subtle block text-xs">{{ site() || 'No site' }}</span>
    } @else {
      <span class="text-subtle text-sm">—</span>
    }
  `,
})
export class SubnetCell {
  readonly name = input('');
  readonly site = input('');
}

/** Tag chips, wrapping. */
@Component({
  selector: 'app-tags-cell',
  imports: [TagChip],
  host: { class: 'flex flex-wrap gap-1' },
  template: `
    @for (tag of tags(); track tag.id) {
      <app-tag-chip [name]="tag.name" [color]="tag.color" />
    } @empty {
      <span class="text-subtle text-sm">—</span>
    }
  `,
})
export class TagsCell {
  readonly tags = input.required<Tag[]>();
}

/** Monospace text, for addresses. */
@Component({
  selector: 'app-mono-cell',
  imports: [CopyButton],
  host: { class: 'flex items-center gap-1' },
  template: `<span class="font-mono text-sm">{{ text() }}</span><app-copy [text]="text()" />`,
})
export class MonoCell {
  readonly text = input('');
}
