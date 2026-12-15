import { Component, input } from '@angular/core';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { Status } from '../../shared/kit';

@Component({
  selector: 'app-field-name',
  template: `
    <span class="block font-medium">{{ name() }}</span>
    <span class="text-subtle block font-mono text-xs">{{ fieldKey() }}</span>
  `,
})
export class FieldName {
  readonly name = input.required<string>();
  readonly fieldKey = input.required<string>();
}

@Component({
  selector: 'app-field-type',
  imports: [HlmBadgeImports],
  template: `
    <span hlmBadge variant="secondary" class="font-normal">{{ type() }}</span>
    @if (options()) {
      <span class="text-subtle ms-2 text-xs">{{ options() }} {{ options() === 1 ? 'option' : 'options' }}</span>
    }
  `,
})
export class FieldType {
  readonly type = input.required<string>();
  readonly options = input(0);
}

@Component({
  selector: 'app-field-text',
  template: `<span class="text-muted-foreground block" [class.whitespace-normal]="wrap()" [class.max-w-80]="wrap()">{{ text() }}</span>`,
})
export class FieldText {
  readonly text = input('');
  readonly wrap = input(false);
}

@Component({
  selector: 'app-field-required',
  imports: [Status],
  template: `
    @if (required()) {
      <app-status tone="ok">Required</app-status>
    } @else {
      <span class="text-subtle">Optional</span>
    }
  `,
})
export class FieldRequired {
  readonly required = input(false);
}
