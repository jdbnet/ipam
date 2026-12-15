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
    document.documentElement.style.setProperty('--brand', hex);
  }
}

function normalizeHex(color: string | undefined): string | null {
  const value = color?.trim() ?? '';
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  return null;
}

