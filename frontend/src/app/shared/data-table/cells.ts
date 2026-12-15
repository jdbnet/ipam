import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputImports } from '@spartan-ng/helm/input';

export interface RowAction {
  label: string;
  variant?: 'outline' | 'destructive' | 'ghost';
  run: () => void;
}

@Component({
  selector: 'app-table-link',
  imports: [RouterLink],
  template: `<a [routerLink]="link()" class="underline-offset-4 hover:underline" [class.font-mono]="mono()">{{ label() }}</a>`,
})
export class TableLink {
  readonly link = input.required<string | readonly unknown[]>();
  readonly label = input.required<string>();
  readonly mono = input(false);
}

@Component({
  selector: 'app-table-text',
  template: `<span [class.font-mono]="mono()">{{ text() }}</span>`,
})
export class TableText {
  readonly text = input('');
  readonly mono = input(false);
}

@Component({
  selector: 'app-table-badge',
  imports: [HlmBadgeImports],
  template: `<span hlmBadge [variant]="variant()">{{ text() }}</span>`,
})
export class TableBadge {
  readonly text = input.required<string>();
  readonly variant = input<'secondary' | 'destructive'>('secondary');
}

@Component({
  selector: 'app-table-label',
  imports: [HlmBadgeImports],
  template: `
    <span class="inline-flex items-center gap-2">
      {{ text() }}
      @if (badge()) {
        <span hlmBadge variant="secondary">{{ badge() }}</span>
      }
    </span>
  `,
})
export class TableLabel {
  readonly text = input('');
  readonly badge = input('');
}

@Component({
  selector: 'app-table-badges',
  imports: [HlmBadgeImports],
  template: `
    <div class="flex flex-wrap gap-1">
      @for (item of items(); track item) {
        <span hlmBadge variant="secondary">{{ item }}</span>
      }
    </div>
  `,
})
export class TableBadges {
  readonly items = input.required<string[]>();
}

@Component({
  selector: 'app-table-check',
  template: `
    <input type="checkbox" [attr.aria-label]="label()" [checked]="checked()" (change)="changed()($any($event.target).checked)" />
  `,
})
export class TableCheck {
  readonly label = input.required<string>();
  readonly checked = input(false);
  readonly changed = input.required<(checked: boolean) => void>();
}

@Component({
  selector: 'app-row-actions',
  imports: [HlmButtonImports],
  template: `
    <div class="flex flex-wrap gap-2">
      @for (action of actions(); track action.label) {
        <button hlmBtn [variant]="action.variant ?? 'outline'" size="sm" type="button" (click)="action.run()">
          {{ action.label }}
        </button>
      }
    </div>
  `,
})
export class RowActions {
  readonly actions = input.required<RowAction[]>();
}

@Component({
  selector: 'app-color-swatch',
  template: `
    <span class="inline-flex items-center gap-2">
      <span class="inline-block size-4 rounded-full border" [style.background]="color() || 'transparent'"></span>
      <span class="font-mono">{{ color() }}</span>
    </span>
  `,
})
export class ColorSwatch {
  readonly color = input('');
}

@Component({
  selector: 'app-note-field',
  imports: [HlmButtonImports, HlmInputImports],
  template: `
    <form class="flex gap-2" (submit)="save()(id()); $event.preventDefault()">
      <label class="sr-only" [attr.for]="'notes-' + id()">Notes for {{ address() }}</label>
      <input hlmInput [id]="'notes-' + id()" [name]="'notes-' + id()" [value]="value()" (input)="edit()(id(), $any($event.target).value)" />
      <button hlmBtn variant="outline" size="sm" type="submit">Save</button>
    </form>
  `,
})
export class NoteField {
  readonly id = input.required<number>();
  readonly address = input.required<string>();
  readonly value = input('');
  readonly edit = input.required<(id: number, value: string) => void>();
  readonly save = input.required<(id: number) => void>();
}
