import { BooleanInput } from '@angular/cdk/coercion';
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { BrnSelectContent, BrnSelectList, injectBrnSelectBase } from '@spartan-ng/brain/select';
import { classes, hlm } from '@spartan-ng/helm/utils';
import { HlmSelectScrollDown } from './hlm-select-scroll-down';
import { HlmSelectScrollUp } from './hlm-select-scroll-up';

@Component({
  selector: 'hlm-select-content',
  exportAs: 'hlmSelectContent',
  imports: [HlmSelectScrollUp, HlmSelectScrollDown, BrnSelectList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  hostDirectives: [BrnSelectContent],
  template: `
    @if (showScroll()) {
      <hlm-select-scroll-up />
    }

    <div class="bg-popover sticky top-0 z-10 p-1.5">
      <input
        #search
        type="text"
        placeholder="Search"
        aria-label="Search options"
        class="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full rounded-md border px-2 text-sm outline-none focus-visible:ring-2"
        (input)="filter($any($event.target).value)"
        (keydown)="onSearchKey($event)"
        (mousedown)="$event.stopPropagation()"
        (click)="$event.stopPropagation()"
      />
    </div>

    <div brnSelectList [class]="_computedListboxClasses()">
      <ng-content />
    </div>

    @if (empty()) {
      <p class="text-muted-foreground px-2 py-1.5 text-sm">No matches</p>
    }

    @if (showScroll()) {
      <hlm-select-scroll-down />
    }
  `,
})
export class HlmSelectContent {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly select = injectBrnSelectBase();
  private readonly search = viewChild<ElementRef<HTMLInputElement>>('search');

  protected readonly _computedListboxClasses = computed(() => hlm('flex flex-col'));
  protected readonly empty = signal(false);

  public readonly showScroll = input<boolean, BooleanInput>(false, { transform: booleanAttribute });

  constructor() {
    classes(() => [
      'bg-popover no-scrollbar text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 max-h-72 min-w-36 flex-col rounded-md shadow-md ring-1 duration-100 relative flex w-(--brn-select-width) overflow-x-hidden overflow-y-auto',
      this.showScroll() && 'scroll-py-6',
    ]);
    afterNextRender(() => this.search()?.nativeElement.focus());
  }

  /** The search box has focus, so it passes the list keys on; Spartan otherwise hears them on the trigger. */
  protected onSearchKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') return;
    event.stopPropagation();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.select.keyManager.onKeydown(event);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.select.selectActiveItem();
    } else if (event.key === 'Tab') {
      this.select.close();
    }
  }

  protected filter(raw: string): void {
    const term = raw.trim().toLowerCase();
    let visible = 0;
    const items = this.host.nativeElement.querySelectorAll('[data-slot=select-item]');
    for (const item of items) {
      if (!(item instanceof HTMLElement)) continue;
      const match = !term || (item.textContent ?? '').toLowerCase().includes(term);
      item.style.display = match ? '' : 'none';
      if (match) visible++;
    }
    this.empty.set(term !== '' && visible === 0);
  }
}
