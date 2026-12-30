import { CdkScrollable } from '@angular/cdk/scrolling';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronsUpDown,
  lucideCircleUser,
  lucideCornerDownLeft,
  lucideFileText,
  lucideHouse,
  lucideLayoutList,
  lucideListPlus,
  lucideLogOut,
  lucideMapPin,
  lucideMoon,
  lucideNetwork,
  lucidePlus,
  lucideSearch,
  lucideServer,
  lucideSettings,
  lucideSun,
  lucideTag,
  lucideUsers,
  lucideWarehouse,
} from '@ng-icons/lucide';
import { filter } from 'rxjs';
import { HlmBreadcrumbImports } from '@spartan-ng/helm/breadcrumb';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmKbdImports } from '@spartan-ng/helm/kbd';
import { HlmScrollAreaImports } from '@spartan-ng/helm/scroll-area';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmSidebarImports } from '@spartan-ng/helm/sidebar';
import { NgScrollbarModule } from 'ngx-scrollbar';
import { Api, errorMessage } from '../../core/api';
import type { SearchResults } from '../../core/models';
import { PageTitle } from '../../core/page';
import { Session } from '../../core/session';
import { Theme } from '../../core/theme';
import { initials } from '../../shared/kit';
import { Logo } from '../../shared/logo';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  exact: boolean;
  permission: string | null;
  group: 'Workspace' | 'Inventory' | 'Administration';
}

interface CommandAction {
  label: string;
  icon: string;
  permission: string;
  run: () => void;
}

const NAV: NavItem[] = [
  { to: '/', label: 'Overview', icon: 'lucideHouse', exact: true, permission: 'view_index', group: 'Workspace' },
  { to: '/subnets', label: 'Subnets', icon: 'lucideNetwork', exact: false, permission: 'view_subnet', group: 'Inventory' },
  { to: '/devices', label: 'Devices', icon: 'lucideServer', exact: false, permission: 'view_devices', group: 'Inventory' },
  { to: '/racks', label: 'Racks', icon: 'lucideWarehouse', exact: false, permission: 'view_racks', group: 'Inventory' },
  { to: '/tags', label: 'Tags', icon: 'lucideTag', exact: true, permission: 'view_tags', group: 'Inventory' },
  { to: '/users', label: 'Users and roles', icon: 'lucideUsers', exact: true, permission: 'view_users', group: 'Administration' },
  { to: '/custom-fields', label: 'Custom fields', icon: 'lucideLayoutList', exact: true, permission: 'view_custom_fields', group: 'Administration' },
  { to: '/audit', label: 'Audit log', icon: 'lucideFileText', exact: true, permission: 'view_audit', group: 'Administration' },
  { to: '/settings', label: 'Settings', icon: 'lucideSettings', exact: true, permission: 'view_settings', group: 'Administration' },
];

const EMPTY_RESULTS: SearchResults = { subnets: [], ips: [], devices: [], tags: [], racks: [], sites: [] };

/** Server search hits carry this prefix so the palette's filter always keeps them. */
const HIT = '\u0000hit ';

/** Results shown per group until "Show all" is chosen. */
const GROUP_LIMIT = 6;
type Group = keyof SearchResults;

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    Logo,
    RouterLink,
    RouterLinkActive,
    NgIcon,
    NgScrollbarModule,
    CdkScrollable,
    HlmBreadcrumbImports,
    HlmButtonImports,
    HlmCommandImports,
    HlmDropdownMenuImports,
    HlmKbdImports,
    HlmScrollAreaImports,
    HlmSeparatorImports,
    HlmSidebarImports,
  ],
  providers: [
    provideIcons({
      lucideHouse,
      lucideNetwork,
      lucideServer,
      lucideWarehouse,
      lucideTag,
      lucideFileText,
      lucideUsers,
      lucideSettings,
      lucideLayoutList,
      lucideCircleUser,
      lucideSearch,
      lucideSun,
      lucideMoon,
      lucideLogOut,
      lucideChevronsUpDown,
      lucidePlus,
      lucideListPlus,
      lucideMapPin,
      lucideCornerDownLeft,
    }),
  ],
  host: {
    '(document:keydown)': 'onKeydown($event)',
  },
  templateUrl: './shell.html',
})
export class Shell {
  readonly session = inject(Session);
  readonly theme = inject(Theme);
  readonly page = inject(PageTitle);
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly url = signal(this.router.url);
  readonly searchOpen = signal(false);
  readonly searchQuery = signal('');
  readonly searchLoading = signal(false);
  readonly searchError = signal('');
  readonly results = signal<SearchResults>(EMPTY_RESULTS);
  readonly isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  readonly hit = HIT;
  readonly expanded = signal<Group[]>([]);
  readonly shown = computed<SearchResults>(() => {
    const results = this.results();
    const expanded = this.expanded();
    const cap = <T>(group: Group, items: T[]) => (expanded.includes(group) ? items : items.slice(0, GROUP_LIMIT));
    return {
      devices: cap('devices', results.devices),
      subnets: cap('subnets', results.subnets),
      ips: cap('ips', results.ips),
      racks: cap('racks', results.racks),
      tags: cap('tags', results.tags),
      sites: cap('sites', results.sites),
    };
  });

  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private searchGeneration = 0;

  /** Pages and actions match on their label; server search hits are always kept. */
  readonly filter = (value: string, search: string) =>
    value.startsWith(HIT) || value.toLowerCase().includes(search.trim().toLowerCase());

  readonly nav = computed(() => NAV.filter((item) => !item.permission || this.session.can(item.permission)));

  readonly groups = computed(() =>
    (['Workspace', 'Inventory', 'Administration'] as const)
      .map((label) => ({ label, items: this.nav().filter((item) => item.group === label) }))
      .filter((group) => group.items.length > 0),
  );

  readonly actions = computed<CommandAction[]>(() =>
    (
      [
        { label: 'Add subnet', icon: 'lucidePlus', permission: 'add_subnet', run: () => this.go(['/subnets'], { new: 1 }) },
        { label: 'Add device', icon: 'lucidePlus', permission: 'add_device', run: () => this.go(['/devices'], { new: 1 }) },
        { label: 'Bulk create devices', icon: 'lucideListPlus', permission: 'add_device', run: () => this.go(['/devices'], { bulk: 1 }) },
        { label: 'Add rack', icon: 'lucidePlus', permission: 'add_rack', run: () => this.go(['/racks'], { new: 1 }) },
        { label: 'Add tag', icon: 'lucidePlus', permission: 'add_tag', run: () => this.go(['/tags'], { new: 1 }) },
        { label: 'Add user', icon: 'lucidePlus', permission: 'manage_users', run: () => this.go(['/users'], { new: 1 }) },
      ] satisfies CommandAction[]
    ).filter((action) => this.session.can(action.permission)),
  );

  readonly section = computed(() => {
    const path = this.url().split('?')[0].split('#')[0];
    if (path === '/account') return { label: 'Account', to: '/account' };
    const match = NAV.find((item) => (item.exact ? path === item.to : path === item.to || path.startsWith(`${item.to}/`)));
    return match ? { label: match.label, to: match.to } : { label: 'Overview', to: '/' };
  });

  readonly initials = computed(() => initials(this.session.user()?.name || this.session.user()?.email));

  readonly hasResults = computed(() => {
    const r = this.results();
    return r.devices.length + r.subnets.length + r.ips.length + r.racks.length + r.tags.length + r.sites.length > 0;
  });

  constructor() {
    // "Servers · IPAM", so tabs and history can be told apart.
    effect(() => {
      document.title = `${this.page.detail() || this.section().label} · ${this.session.productName()}`;
    });
    inject(DestroyRef).onDestroy(() => (document.title = this.session.productName()));

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => this.url.set(event.urlAfterRedirects));
  }

  showAll(group: Group): void {
    this.expanded.update((groups) => [...groups, group]);
  }

  openSearch(): void {
    this.expanded.set([]);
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
    this.expanded.set([]);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.runSearch(), 200);
  }

  async go(commands: unknown[], queryParams?: Record<string, unknown>): Promise<void> {
    this.searchOpen.set(false);
    await this.router.navigate(commands, { queryParams });
  }

  toggleTheme(): void {
    this.searchOpen.set(false);
    this.theme.toggle();
  }

  async logout(): Promise<void> {
    this.searchOpen.set(false);
    await this.session.logout();
    await this.router.navigate(['/login']);
  }

  onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
    const modK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
    if (modK || (event.key === '/' && !typing)) {
      event.preventDefault();
      if (this.searchOpen()) this.searchOpen.set(false);
      else this.openSearch();
    }
  }

  private async runSearch(): Promise<void> {
    const query = this.searchQuery().trim();
    const generation = ++this.searchGeneration;
    if (query.length < 2) {
      this.results.set(EMPTY_RESULTS);
      this.searchLoading.set(false);
      return;
    }
    this.searchLoading.set(true);
    this.searchError.set('');
    try {
      const data = await this.api.search(query);
      if (generation !== this.searchGeneration) return;
      this.results.set({
        subnets: data.subnets ?? [],
        ips: data.ips ?? [],
        devices: data.devices ?? [],
        tags: data.tags ?? [],
        racks: data.racks ?? [],
        sites: data.sites ?? [],
      });
    } catch (err) {
      if (generation === this.searchGeneration) this.searchError.set(errorMessage(err));
    } finally {
      if (generation === this.searchGeneration) this.searchLoading.set(false);
    }
  }
}
