import { Component, input, model, output } from '@angular/core';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';

@Component({
  selector: 'app-confirm',
  imports: [HlmAlertDialogImports, HlmButtonImports],
  template: `
    <hlm-alert-dialog
      [state]="open() ? 'open' : 'closed'"
      (stateChanged)="open.set($event === 'open')"
    >
      <hlm-alert-dialog-content *hlmAlertDialogPortal>
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle>{{ title() }}</h2>
          <p hlmAlertDialogDescription>{{ description() }}</p>
        </hlm-alert-dialog-header>
        <hlm-alert-dialog-footer>
          <button hlmBtn variant="outline" hlmAlertDialogCancel type="button">Cancel</button>
          <button hlmBtn variant="destructive" type="button" (click)="confirm()">
            {{ action() }}
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class Confirm {
  readonly open = model(false);
  readonly title = input('Confirm');
  readonly description = input('This cannot be undone.');
  readonly action = input('Delete');
  readonly confirmed = output<void>();

  confirm(): void {
    this.confirmed.emit();
    this.open.set(false);
  }
}
