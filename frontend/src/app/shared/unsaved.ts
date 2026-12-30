import { Component, inject, input, signal, viewChild } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { Session } from '../core/session';
import { Confirm } from './confirm';

/** Asks before unsaved edits are lost, on leaving the page or closing the tab. */
@Component({
  selector: 'app-unsaved',
  imports: [Confirm],
  host: { '(window:beforeunload)': 'onUnload($event)' },
  template: `
    <app-confirm
      [open]="asking()"
      (openChange)="!$event && answer(false)"
      (confirmed)="answer(true)"
      title="Discard changes?"
      description="You have changes on this page that are not saved."
      action="Discard changes"
    />
  `,
})
export class Unsaved {
  private readonly session = inject(Session);

  readonly dirty = input.required<boolean>();
  readonly asking = signal(false);
  private resolve: ((leave: boolean) => void) | null = null;

  confirmLeave(): boolean | Promise<boolean> {
    // A lost session goes to sign-in regardless: nothing could be saved.
    if (!this.dirty() || !this.session.loggedIn()) return true;
    this.answer(false);
    this.asking.set(true);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  answer(leave: boolean): void {
    this.asking.set(false);
    this.resolve?.(leave);
    this.resolve = null;
  }

  onUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
}

export interface HasUnsaved {
  unsaved: ReturnType<typeof viewChild<Unsaved>>;
}

export const unsavedGuard: CanDeactivateFn<HasUnsaved> = (page) => page.unsaved()?.confirmLeave() ?? true;
