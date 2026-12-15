import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCheck,
  lucideCopy,
  lucideKeyRound,
  lucidePencil,
  lucidePlus,
  lucideShieldCheck,
  lucideTrash2,
  lucideTriangleAlert,
  lucideUsers,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmScrollAreaImports } from '@spartan-ng/helm/scroll-area';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { NgScrollbarModule } from 'ngx-scrollbar';
import { Api, errorMessage } from '../../core/api';
import type { PermissionRow, RoleRow, UserRow } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';
import { Count, RowMenu, Search, Status, initials, plural } from '../../shared/kit';

/** Avatar initials, name and email in one cell. */
@Component({
  selector: 'app-user-cell',
  template: `
    <div class="flex items-center gap-3">
      <span class="bg-muted grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold" aria-hidden="true">{{ letters() }}</span>
      <span class="grid min-w-0 leading-tight">
        <span class="truncate font-medium">{{ name() }}</span>
        <span class="text-muted-foreground truncate text-xs">{{ email() }}</span>
      </span>
    </div>
  `,
})
class UserCell {
  readonly name = input.required<string>();
  readonly email = input.required<string>();
  readonly letters = computed(() => initials(this.name() || this.email()));
}

@Component({
  selector: 'app-badge-cell',
  imports: [HlmBadgeImports],
  template: `
    @if (text()) {
      <span hlmBadge variant="outline" class="font-normal">{{ text() }}</span>
    } @else {
      <span class="text-subtle">{{ empty() }}</span>
    }
  `,
})
class BadgeCell {
  readonly text = input('');
  readonly empty = input('None');
}

@Component({
  selector: 'app-mfa-cell',
  imports: [Status],
  template: `<app-status [tone]="required() ? 'ok' : 'idle'">{{ required() ? 'Required' : 'Optional' }}</app-status>`,
})
class MfaCell {
  readonly required = input(false);
}

@Component({
  selector: 'app-perm-cell',
  template: `
    <span class="tabular-nums">{{ count() }}</span>
    <span class="text-subtle"> of {{ total() }}</span>
  `,
})
class PermCell {
  readonly count = input(0);
  readonly total = input(0);
}

@Component({
  selector: 'app-role-cell',
  template: `
    <span class="font-medium">{{ name() }}</span>
    @if (description()) {
      <span class="text-subtle block max-w-80 truncate text-xs">{{ description() }}</span>
    }
  `,
})
class RoleCell {
  readonly name = input.required<string>();
  readonly description = input('');
}

const userCol = createColumnHelper<DataTableFeatures, UserRow>();
const roleCol = createColumnHelper<DataTableFeatures, RoleRow>();

@Component({
  selector: 'app-users',
  imports: [
    NgIcon,
    NgScrollbarModule,
    HlmAlertImports,
    HlmButtonImports,
    HlmCheckboxImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmInputGroupImports,
    HlmScrollAreaImports,
    HlmSelectImports,
    HlmSwitchImports,
    HlmTabsImports,
    DataTable,
    Confirm,
    Count,
    Search,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucidePencil,
      lucideKeyRound,
      lucideTrash2,
      lucideCopy,
      lucideCheck,
      lucideUsers,
      lucideShieldCheck,
      lucideTriangleAlert,
    }),
  ],
  templateUrl: './users.html',
})
export class Users {
  readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);

  readonly tab = signal<'users' | 'roles'>('users');
  readonly query = signal('');
  readonly loading = signal(true);
  readonly users = signal<UserRow[]>([]);
  readonly roles = signal<RoleRow[]>([]);
  readonly permissions = signal<PermissionRow[]>([]);

  // user dialog
  readonly userOpen = signal(false);
  readonly editingUser = signal<UserRow | null>(null);
  readonly name = signal('');
  readonly email = signal('');
  readonly password = signal('');
  readonly roleId = signal<number | null>(null);
  readonly userError = signal('');
  readonly saving = signal(false);

  // role dialog
  readonly roleOpen = signal(false);
  readonly editingRole = signal<RoleRow | null>(null);
  readonly roleName = signal('');
  readonly roleDescription = signal('');
  readonly require2fa = signal(false);
  readonly permissionIds = signal<number[]>([]);
  readonly roleError = signal('');

  // API key dialog
  readonly keyUser = signal<UserRow | null>(null);
  readonly apiKey = signal('');
  readonly keyBusy = signal(false);
  readonly copied = signal(false);
  readonly origin = location.origin;

  readonly pendingUser = signal<UserRow | null>(null);
  readonly pendingRole = signal<RoleRow | null>(null);

  readonly roleToText = (id: number | null) => this.roles().find((role) => role.id === id)?.name ?? 'No role';

  readonly members = computed(() => {
    const counts = new Map<number, number>();
    for (const user of this.users()) if (user.role_id) counts.set(user.role_id, (counts.get(user.role_id) ?? 0) + 1);
    return counts;
  });

  readonly filteredUsers = computed(() => {
    const term = this.query().trim().toLowerCase();
    return term
      ? this.users().filter((user) => `${user.name} ${user.email} ${user.role_name ?? ''}`.toLowerCase().includes(term))
      : this.users();
  });

  readonly filteredRoles = computed(() => {
    const term = this.query().trim().toLowerCase();
    return term
      ? this.roles().filter((role) => `${role.name} ${role.description ?? ''}`.toLowerCase().includes(term))
      : this.roles();
  });

  readonly userColumns = computed(() => {
    const canManage = this.session.can('manage_users');
    const roles = this.roles();
    return userCol.columns([
      userCol.accessor('name', {
        header: 'User',
        sortFn: 'alphanumeric',
        cell: ({ row }) => flexRenderComponent(UserCell, { inputs: { name: row.original.name, email: row.original.email } }),
      }),
      userCol.accessor('role_name', {
        header: 'Role',
        sortFn: 'alphanumeric',
        cell: ({ getValue }) => flexRenderComponent(BadgeCell, { inputs: { text: getValue() ?? '', empty: 'No role' } }),
      }),
      userCol.accessor((row) => !!roles.find((role) => role.id === row.role_id)?.require_2fa, {
        id: 'mfa',
        header: 'Two-factor',
        sortFn: 'basic',
        cell: ({ getValue }) => flexRenderComponent(MfaCell, { inputs: { required: getValue() } }),
      }),
      userCol.display({
        id: 'actions',
        header: '',
        meta: { className: 'w-12' },
        cell: ({ row }) =>
          flexRenderComponent(RowMenu, {
            inputs: {
              label: row.original.name,
              actions: canManage
                ? [
                    { label: 'Edit', icon: 'lucidePencil', run: () => this.openEditUser(row.original) },
                    { label: 'API key…', icon: 'lucideKeyRound', run: () => this.openKey(row.original) },
                    {
                      label: 'Delete',
                      icon: 'lucideTrash2',
                      destructive: true,
                      disabled: row.original.id === this.session.user()?.id,
                      run: () => this.pendingUser.set(row.original),
                    },
                  ].filter((action) => !(action.destructive && action.disabled))
                : [],
            },
          }),
      }),
    ]);
  });

  readonly roleColumns = computed(() => {
    const canManage = this.session.can('manage_roles');
    const members = this.members();
    const total = this.permissions().length;
    return roleCol.columns([
      roleCol.accessor('name', {
        header: 'Role',
        sortFn: 'alphanumeric',
        cell: ({ row }) =>
          flexRenderComponent(RoleCell, {
            inputs: { name: row.original.name, description: row.original.description ?? '' },
          }),
      }),
      roleCol.accessor((row) => members.get(row.id) ?? 0, {
        id: 'members',
        header: 'Members',
        sortFn: 'basic',
        meta: { className: 'tabular-nums' },
      }),
      roleCol.accessor((row) => row.permissions?.length ?? 0, {
        id: 'permissions',
        header: 'Permissions',
        sortFn: 'basic',
        cell: ({ getValue }) => (total ? flexRenderComponent(PermCell, { inputs: { count: getValue(), total } }) : getValue()),
      }),
      roleCol.accessor((row) => !!row.require_2fa, {
        id: 'mfa',
        header: 'Two-factor',
        sortFn: 'basic',
        cell: ({ getValue }) => flexRenderComponent(MfaCell, { inputs: { required: getValue() } }),
      }),
      roleCol.display({
        id: 'actions',
        header: '',
        meta: { className: 'w-12' },
        cell: ({ row }) =>
          flexRenderComponent(RowMenu, {
            inputs: {
              label: row.original.name,
              actions: canManage
                ? [
                    { label: 'Edit', icon: 'lucidePencil', run: () => this.openEditRole(row.original) },
                    { label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => this.pendingRole.set(row.original) },
                  ]
                : [],
            },
          }),
      }),
    ]);
  });

  readonly permissionGroups = computed(() => {
    const groups = new Map<string, PermissionRow[]>();
    for (const permission of this.permissions()) {
      const category = permission.category || 'General';
      groups.set(category, [...(groups.get(category) ?? []), permission]);
    }
    return [...groups.entries()].map(([name, items]) => ({ name, items }));
  });

  readonly plural = plural;

  constructor() {
    void this.load().then(() => {
      if (this.route.snapshot.queryParamMap.get('new') && this.session.can('manage_users')) this.openAddUser();
    });
  }

  label(permission: string): string {
    const text = permission.replace(/_/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // ---------------- users

  openAddUser(): void {
    this.editingUser.set(null);
    this.name.set('');
    this.email.set('');
    this.password.set('');
    this.roleId.set(null);
    this.userError.set('');
    this.userOpen.set(true);
  }

  openEditUser(user: UserRow): void {
    this.editingUser.set(user);
    this.name.set(user.name);
    this.email.set(user.email);
    this.password.set('');
    this.roleId.set(user.role_id ?? null);
    this.userError.set('');
    this.userOpen.set(true);
  }

  async saveUser(event: Event): Promise<void> {
    event.preventDefault();
    const editing = this.editingUser();
    if (!this.name().trim() || !this.email().trim() || (!editing && !this.password())) {
      this.userError.set(editing ? 'Name and email are required.' : 'Name, email and a password are required.');
      return;
    }
    this.saving.set(true);
    this.userError.set('');
    const body = {
      name: this.name().trim(),
      email: this.email().trim(),
      password: this.password() || undefined,
      role_id: this.roleId() ?? undefined,
    };
    try {
      if (editing) await this.api.updateUser(editing.id, body);
      else await this.api.createUser({ ...body, password: this.password() });
      this.userOpen.set(false);
      toast.success(editing ? `Saved ${body.name}` : `Added ${body.name}`);
      await this.load();
    } catch (err) {
      this.userError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDeleteUser(): Promise<void> {
    const user = this.pendingUser();
    if (!user) return;
    try {
      await this.api.deleteUser(user.id);
      toast.success(`Deleted ${user.name}`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingUser.set(null);
    }
  }

  // ---------------- API keys

  openKey(user: UserRow): void {
    this.keyUser.set(user);
    this.apiKey.set('');
    this.copied.set(false);
  }

  closeKey(): void {
    this.keyUser.set(null);
    this.apiKey.set('');
  }

  async generateKey(): Promise<void> {
    const user = this.keyUser();
    if (!user) return;
    this.keyBusy.set(true);
    try {
      const result = await this.api.regenerateApiKey(user.id);
      this.apiKey.set(result.api_key);
      this.copied.set(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.keyBusy.set(false);
    }
  }

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      toast.success('Copied to clipboard');
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      toast.error('Copy failed. Select the key and copy it manually.');
    }
  }

  // ---------------- roles

  openAddRole(): void {
    this.editingRole.set(null);
    this.roleName.set('');
    this.roleDescription.set('');
    this.require2fa.set(false);
    this.permissionIds.set([]);
    this.roleError.set('');
    this.roleOpen.set(true);
  }

  openEditRole(role: RoleRow): void {
    this.editingRole.set(role);
    this.roleName.set(role.name);
    this.roleDescription.set(role.description || '');
    this.require2fa.set(!!role.require_2fa);
    this.permissionIds.set((role.permissions ?? []).map((permission) => permission.id));
    this.roleError.set('');
    this.roleOpen.set(true);
  }

  togglePerm(id: number, checked: boolean): void {
    this.permissionIds.update((current) =>
      checked ? [...new Set([...current, id])] : current.filter((item) => item !== id),
    );
  }

  groupState(items: PermissionRow[]): boolean | 'indeterminate' {
    const selected = items.filter((item) => this.permissionIds().includes(item.id)).length;
    return selected === 0 ? false : selected === items.length ? true : 'indeterminate';
  }

  toggleGroup(items: PermissionRow[], checked: boolean): void {
    const ids = items.map((item) => item.id);
    this.permissionIds.update((current) =>
      checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)),
    );
  }

  async saveRole(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.roleName().trim()) {
      this.roleError.set('A role needs a name.');
      return;
    }
    const body = {
      name: this.roleName().trim(),
      description: this.roleDescription().trim(),
      require_2fa: this.require2fa(),
      permission_ids: this.permissionIds(),
    };
    this.saving.set(true);
    try {
      const editing = this.editingRole();
      if (editing) await this.api.updateRole(editing.id, body);
      else await this.api.createRole(body);
      this.roleOpen.set(false);
      toast.success(editing ? `Saved ${body.name}` : `Added ${body.name}`);
      await this.load();
    } catch (err) {
      this.roleError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmDeleteRole(): Promise<void> {
    const role = this.pendingRole();
    if (!role) return;
    try {
      await this.api.deleteRole(role.id);
      toast.success(`Deleted ${role.name}`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.pendingRole.set(null);
    }
  }

  private async load(): Promise<void> {
    try {
      const [users, roles] = await Promise.all([this.api.users(), this.api.roles()]);
      this.users.set(users);
      this.roles.set(roles);
      if (this.session.can('manage_roles') && !this.permissions().length) {
        this.permissions.set(await this.api.permissions().catch(() => []));
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
