import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'ipam-theme';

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

}
