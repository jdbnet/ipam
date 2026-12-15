import { Injectable, computed, inject, signal } from '@angular/core';
import type { MeResponse } from './models';
import { Api } from './api';
import { Theme } from './theme';

const DEFAULT_ORG = {
  name: '',
  logo: 'https://assets.jdbnet.co.uk/projects/ipam.png',
  accent: '#1ebe8a',
};

@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api);
  private readonly theme = inject(Theme);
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
      logo: me.org?.logo || DEFAULT_ORG.logo,
      accent,
    });
    this.theme.applyAccent(accent);
    document.title = this.productName();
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
