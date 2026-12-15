import { Component, computed, effect, input, model, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucidePipette } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';

interface Hsv {
  h: number;
  s: number;
  v: number;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A shadcn-style colour picker on Spartan's popover: a saturation/brightness area, a hue slider, a hex field and
 * (where the browser has one) an eyedropper. Both sliders work with the arrow keys; Shift moves in bigger steps.
 */
@Component({
  selector: 'app-color-picker',
  imports: [NgIcon, HlmButtonImports, HlmInputGroupImports, HlmPopoverImports],
  providers: [provideIcons({ lucidePipette, lucideChevronDown })],
  host: { class: 'block' },
  template: `
    <hlm-popover align="start" sideOffset="6">
      <button
        hlmPopoverTrigger
        hlmBtn
        variant="outline"
        type="button"
        class="w-full justify-start gap-2 px-2.5 font-normal"
        [id]="buttonId()"
      >
        <span class="size-5 shrink-0 rounded-sm border" [style.background]="valid() ? value() : 'transparent'" aria-hidden="true"></span>
        <span class="font-mono text-sm">{{ valid() ? value().toUpperCase() : 'Pick a colour' }}</span>
        <ng-icon name="lucideChevronDown" class="text-muted-foreground ms-auto" aria-hidden="true" />
      </button>

      <hlm-popover-content class="w-64 gap-3 p-3" *hlmPopoverPortal="let ctx">
        <div
          class="relative h-36 w-full cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          [style.background]="'hsl(' + hsv().h + ' 100% 50%)'"
          role="slider"
          tabindex="0"
          aria-label="Saturation and brightness"
          [attr.aria-valuetext]="'Saturation ' + pct(hsv().s) + '%, brightness ' + pct(hsv().v) + '%'"
          (pointerdown)="startArea($event)"
          (pointermove)="moveArea($event)"
          (pointerup)="stop($event)"
          (keydown)="keyArea($event)"
        >
          <div class="pointer-events-none absolute inset-0 rounded-md bg-[linear-gradient(to_right,#fff,transparent)]"></div>
          <div class="pointer-events-none absolute inset-0 rounded-md bg-[linear-gradient(to_top,#000,transparent)]"></div>
          <span
            class="pointer-events-none absolute size-4 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.3)]"
            [style.left.%]="hsv().s * 100"
            [style.bottom.%]="hsv().v * 100"
            [style.background]="value()"
          ></span>
        </div>

        <div
          class="relative h-3 w-full cursor-pointer touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring bg-[linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]"
          role="slider"
          tabindex="0"
          aria-label="Hue"
          aria-valuemin="0"
          aria-valuemax="360"
          [attr.aria-valuenow]="round(hsv().h)"
          (pointerdown)="startHue($event)"
          (pointermove)="moveHue($event)"
          (pointerup)="stop($event)"
          (keydown)="keyHue($event)"
        >
          <span
            class="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.3)]"
            [style.left.%]="(hsv().h / 360) * 100"
            [style.background]="'hsl(' + hsv().h + ' 100% 50%)'"
          ></span>
        </div>

        <div class="flex items-center gap-2">
          <div hlmInputGroup class="h-8 flex-1">
            <div hlmInputGroupAddon>
              <span class="size-3.5 rounded-sm border" [style.background]="valid() ? value() : 'transparent'" aria-hidden="true"></span>
            </div>
            <input
              hlmInputGroupInput
              class="font-mono text-sm uppercase"
              maxlength="7"
              spellcheck="false"
              aria-label="Hex colour"
              [value]="draft()"
              (input)="typeHex($any($event.target).value)"
              (blur)="draft.set(value())"
            />
          </div>
          @if (canSample) {
            <button hlmBtn variant="outline" size="icon-sm" type="button" aria-label="Pick a colour from the screen" (click)="sample()">
              <ng-icon name="lucidePipette" />
            </button>
          }
        </div>
      </hlm-popover-content>
    </hlm-popover>
  `,
})
export class ColorPicker {
  /** The colour as #rrggbb. */
  readonly value = model('#0389d6');
  readonly buttonId = input('');

  protected readonly hsv = signal<Hsv>({ h: 202, s: 0.99, v: 0.84 });
  protected readonly draft = signal('#0389d6');
  protected readonly valid = computed(() => HEX.test(this.value()));
  protected readonly canSample = typeof window !== 'undefined' && 'EyeDropper' in window;
  private dragging: 'area' | 'hue' | null = null;
  /** Set while the picker itself writes the value, so the effect doesn't snap the hue of greys back to 0. */
  private writing = false;

  constructor() {
    // Follow outside changes to the value (opening the dialog for another tag, typing the hex).
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (!this.writing && HEX.test(value)) this.hsv.set(hexToHsv(value, this.hsv().h));
        this.draft.set(value);
      });
    });
  }

  protected pct(n: number): number {
    return Math.round(n * 100);
  }

  protected round(n: number): number {
    return Math.round(n);
  }

  protected startArea(event: PointerEvent): void {
    this.dragging = 'area';
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.moveArea(event);
  }

  protected moveArea(event: PointerEvent): void {
    if (this.dragging !== 'area') return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const s = clamp((event.clientX - box.left) / box.width);
    const v = clamp(1 - (event.clientY - box.top) / box.height);
    this.set({ ...this.hsv(), s, v });
  }

  protected startHue(event: PointerEvent): void {
    this.dragging = 'hue';
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.moveHue(event);
  }

  protected moveHue(event: PointerEvent): void {
    if (this.dragging !== 'hue') return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.set({ ...this.hsv(), h: clamp((event.clientX - box.left) / box.width) * 360 });
  }

  protected stop(event: PointerEvent): void {
    this.dragging = null;
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  }

  protected keyArea(event: KeyboardEvent): void {
    const step = event.shiftKey ? 0.1 : 0.02;
    const { s, v } = this.hsv();
    const next = {
      ArrowLeft: { s: s - step, v },
      ArrowRight: { s: s + step, v },
      ArrowUp: { s, v: v + step },
      ArrowDown: { s, v: v - step },
    }[event.key];
    if (!next) return;
    event.preventDefault();
    this.set({ ...this.hsv(), s: clamp(next.s), v: clamp(next.v) });
  }

  protected keyHue(event: KeyboardEvent): void {
    const step = event.shiftKey ? 15 : 2;
    const delta = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    this.set({ ...this.hsv(), h: Math.min(360, Math.max(0, this.hsv().h + delta)) });
  }

  protected typeHex(text: string): void {
    const raw = text.trim();
    const hex = (raw.startsWith('#') ? raw : `#${raw}`).toLowerCase();
    this.draft.set(hex);
    if (HEX.test(hex)) this.value.set(hex);
  }

  protected async sample(): Promise<void> {
    try {
      const dropper = new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper();
      const result = await dropper.open();
      if (HEX.test(result.sRGBHex)) this.value.set(result.sRGBHex.toLowerCase());
    } catch {
      // Cancelled with Escape.
    }
  }

  private set(next: Hsv): void {
    this.hsv.set(next);
    this.writing = true;
    this.value.set(hsvToHex(next));
    this.writing = false;
  }
}

function clamp(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return '#' + [f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
}

function hexToHsv(hex: string, keepHue: number): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = keepHue;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
