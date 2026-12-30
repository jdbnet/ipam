import { Component, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { copyText } from '../core/clipboard';

/** A small copy button. Inside a table row it shows on hover or focus; on touch screens it always shows. */
@Component({
  selector: 'app-copy',
  imports: [NgIcon],
  providers: [provideIcons({ lucideCheck, lucideCopy })],
  host: { class: 'inline-flex' },
  template: `
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:opacity-100 focus-visible:ring-2 [@media(hover:hover)]:opacity-0 [tr:hover_&]:opacity-100"
      [class.!opacity-100]="copied()"
      [attr.aria-label]="'Copy ' + text()"
      (click)="copy()"
    >
      <ng-icon [name]="copied() ? 'lucideCheck' : 'lucideCopy'" class="text-xs" aria-hidden="true" />
    </button>
    <span class="sr-only" role="status">{{ copied() ? 'Copied' : '' }}</span>
  `,
})
export class CopyButton {
  readonly text = input.required<string>();
  readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  async copy(): Promise<void> {
    if (!(await copyText(this.text()))) {
      toast.error('Could not copy');
      return;
    }
    this.copied.set(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.copied.set(false), 2000);
  }
}
