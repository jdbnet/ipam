import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideFileText,
  lucideHouse,
  lucideLayers,
  lucideMoon,
  lucideNetwork,
  lucideSearch,
  lucideServer,
  lucideSlidersHorizontal,
  lucideSun,
  lucideTag,
  lucideUser,
  lucideUsers,
} from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmSidebarImports } from '@spartan-ng/helm/sidebar';
import { Api, errorMessage } from '../../core/api';
import type { SearchResults } from '../../core/models';
import { Session } from '../../core/session';
import { Theme } from '../../core/theme';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  exact: boolean;
  permission: string | null;
}

const EMPTY_RESULTS: SearchResults = {
  subnets: [],
  ips: [],
  devices: [],
  tags: [],
  racks: [],
  sites: [],
};

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    NgIcon,
    HlmSidebarImports,
    HlmButtonImports,
    HlmCommandImports,
  ],
  providers: [
    provideIcons({
      lucideHouse,
      lucideNetwork,
      lucideServer,
      lucideLayers,
      lucideTag,
      lucideFileText,
      lucideUsers,
      lucideSlidersHorizontal,
      lucideUser,
      lucideSearch,
      lucideSun,
      lucideMoon,
    }),
  ],
  templateUrl: './shell.html',
})
export class Shell {
  readonly session = inject(Session);
  readonly theme = inject(Theme);
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly searchOpen = signal(false);
  readonly searchQuery = signal('');
  readonly searchLoading = signal(false);
  readonly searchError = signal('');
  readonly results = signal<SearchResults>(EMPTY_RESULTS);
  readonly showAll = () => true;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly nav = computed(() =>
    (
      [
        { to: '/', label: 'Home', icon: 'lucideHouse', exact: true, permission: 'view_index' },
        { to: '/subnets', label: 'Subnets', icon: 'lucideNetwork', exact: false, permission: 'view_subnet' },
        { to: '/devices', label: 'Devices', icon: 'lucideServer', exact: false, permission: 'view_devices' },
        { to: '/racks', label: 'Racks', icon: 'lucideLayers', exact: false, permission: 'view_racks' },
        { to: '/tags', label: 'Tags', icon: 'lucideTag', exact: true, permission: 'view_tags' },
        { to: '/audit', label: 'Audit', icon: 'lucideFileText', exact: true, permission: 'view_audit' },
        { to: '/users', label: 'Users', icon: 'lucideUsers', exact: true, permission: 'view_users' },
        {
          to: '/settings',
          label: 'Settings',
          icon: 'lucideSlidersHorizontal',
          exact: true,
          permission: 'view_settings',
        },
        {
          to: '/custom-fields',
          label: 'Fields',
          icon: 'lucideLayers',
          exact: true,
          permission: 'view_custom_fields',
        },
        { to: '/account', label: 'Account', icon: 'lucideUser', exact: true, permission: null },
      ] satisfies NavItem[]
    ).filter((item) => !item.permission || this.session.can(item.permission)),
  );

  readonly hasResults = computed(() => {
    const results = this.results();
    return (
      results.devices.length +
        results.subnets.length +
        results.ips.length +
        results.racks.length +
        results.tags.length +
        results.sites.length >
      0
    );
  });

  constructor() {
    document.addEventListener('keydown', this.onKeydown);
  }

  openSearch(): void {
    this.searchQuery.set('');
    this.results.set(EMPTY_RESULTS);
    this.searchError.set('');
    this.searchOpen.set(true);
  }

  onSearchState(state: 'open' | 'closed'): void {
    this.searchOpen.set(state === 'open');
  }

  queueSearch(query: string): void {
    this.searchQuery.set(query);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.runSearch(), 250);
  }

  async go(commands: unknown[]): Promise<void> {
    this.searchOpen.set(false);
    await this.router.navigate(commands);
  }

  async logout(): Promise<void> {
    await this.session.logout();
    await this.router.navigate(['/login']);
  }

  private readonly onKeydown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
    if (event.key === '/' && !typing) {
      event.preventDefault();
      this.openSearch();
    }
  };

  private async runSearch(): Promise<void> {
    const query = this.searchQuery().trim();
    if (!query) {
      this.results.set(EMPTY_RESULTS);
      return;
    }
    this.searchLoading.set(true);
    this.searchError.set('');
    try {
      const data = await this.api.search(query);
      this.results.set({
        subnets: data.subnets ?? [],
        ips: data.ips ?? [],
        devices: data.devices ?? [],
        tags: data.tags ?? [],
        racks: data.racks ?? [],
        sites: data.sites ?? [],
      });
    } catch (err) {
      this.searchError.set(errorMessage(err));
    } finally {
      this.searchLoading.set(false);
    }
  }
}
