import { Injectable, computed, inject, signal } from '@angular/core';
import type { MeResponse } from './models';
import { Api } from './api';

const DEFAULT_ORG = {
  name: '',
  logo: '',
  accent: '#1ebe8a',
};

/** Logos the server reports when none is set: show the built-in mark for these. */
const BUILT_IN_LOGOS = new Set(['https://assets.jdbnet.co.uk/projects/ipam.png', 'static/dist/favicon.svg', '/favicon.svg']);

export function customLogo(logo: string | undefined | null): string {
  const value = (logo ?? '').trim();
  return value && !BUILT_IN_LOGOS.has(value) ? value : '';
}

@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api);
  private load: Promise<void> | null = null;

  readonly loaded = signal(false);
  readonly loggedIn = signal(false);
  readonly user = signal<MeResponse['user'] | null>(null);
  readonly permissions = signal<string[]>([]);
  readonly org = signal(DEFAULT_ORG);
  readonly version = signal('');

  readonly productName = computed(() => {
    const name = this.org().name.trim();
    return name ? `${name} IPAM` : 'IPAM';
  });

  can(permission: string): boolean {
    return this.permissions().includes(permission);
  }

  async ensure(): Promise<void> {
    if (this.loaded()) return;
    this.load ??= this.fetchMe().finally(() => {
      this.load = null;
    });
    await this.load;
  }

  async fetchMe(): Promise<void> {
    const me = await this.api.me();
    this.apply(me);
    this.loaded.set(true);
  }

  apply(me: MeResponse): void {
    this.loggedIn.set(me.logged_in);
    this.user.set(me.user ?? null);
    this.permissions.set(me.permissions ?? []);
    this.version.set(me.app_version ?? '');
    const accent = me.org?.accent_color || DEFAULT_ORG.accent;
    this.org.set({
      name: me.org?.name ?? '',
      logo: customLogo(me.org?.logo),
      accent,
    });
    document.title = this.productName();
    setFavicon(this.org().logo || 'favicon.svg');
  }

  async login(email: string, password: string) {
    return this.api.login(email, password);
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.clear();
  }

  clear(): void {
    this.loggedIn.set(false);
    this.user.set(null);
    this.permissions.set([]);
    this.loaded.set(true);
  }
}

/** The tab icon is the organisation's logo, the same as the server's /favicon.ico. */
function setFavicon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.removeAttribute('type');
  link.href = href;
}
