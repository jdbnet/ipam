import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'ipam-theme';
const DEFAULT_ACCENT = '#1ebe8a';

@Injectable({ providedIn: 'root' })
export class Theme {
  readonly dark = signal(document.documentElement.classList.contains('dark'));

  toggle(): void {
    this.setDark(!this.dark());
  }

  setDark(value: boolean): void {
    this.dark.set(value);
    document.documentElement.classList.toggle('dark', value);
    localStorage.setItem(STORAGE_KEY, value ? 'dark' : 'light');
  }

  applyAccent(color: string | undefined): void {
    const hex = normalizeHex(color) ?? DEFAULT_ACCENT;
    const foreground = contrastForeground(hex);
    const root = document.documentElement;
    root.style.setProperty('--primary', hex);
    root.style.setProperty('--primary-foreground', foreground);
    root.style.setProperty('--sidebar-primary', hex);
    root.style.setProperty('--sidebar-primary-foreground', foreground);
    root.style.setProperty('--ring', hex);
  }
}

function normalizeHex(color: string | undefined): string | null {
  const value = color?.trim() ?? '';
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  return null;
}

function contrastForeground(hex: string): string {
  const raw = hex.slice(1);
  const channels = [0, 2, 4].map((index) => {
    const channel = Number.parseInt(raw.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance > 0.55 ? '#141416' : '#ffffff';
}
