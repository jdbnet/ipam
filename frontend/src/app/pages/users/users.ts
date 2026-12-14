import { Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { createColumnHelper, flexRenderComponent } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import type { PermissionRow, RoleRow, UserRow } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { RowActions } from '../../shared/data-table/cells';
import { DataTable } from '../../shared/data-table/data-table';
import { type DataTableFeatures } from '../../shared/data-table/features';

const userColumnHelper = createColumnHelper<DataTableFeatures, UserRow>();
const roleColumnHelper = createColumnHelper<DataTableFeatures, RoleRow>();

@Component({
  selector: 'app-users',
  imports: [
    HlmButtonImports,
    HlmCheckboxImports,
    HlmDialogImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSwitchImports,
    HlmTabsImports,
    DataTable,
    Confirm,
  ],
  templateUrl: './users.html',
})
export class Users {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly tab = signal('users');
  readonly users = signal<UserRow[]>([]);
  readonly roles = signal<RoleRow[]>([]);
  readonly permissions = signal<PermissionRow[]>([]);
  readonly error = signal('');
  readonly userOpen = signal(false);
  readonly roleOpen = signal(false);
  readonly editingUserId = signal<number | null>(null);
  readonly editingRoleId = signal<number | null>(null);
  readonly name = signal('');
  readonly email = signal('');
  readonly password = signal('');
  readonly roleId = signal('');
  readonly roleName = signal('');
  readonly roleDescription = signal('');
  readonly require2fa = signal(false);
  readonly permissionIds = signal<number[]>([]);
  readonly apiKey = signal('');
  readonly pendingUser = signal<UserRow | null>(null);
  readonly pendingRole = signal<RoleRow | null>(null);

  readonly userColumns = computed(() => {
    this.session.permissions();
    return userColumnHelper.columns([
      userColumnHelper.accessor('name', { header: 'Name', sortFn: 'alphanumeric' }),
      userColumnHelper.accessor('email', { header: 'Email', sortFn: 'alphanumeric' }),
      userColumnHelper.accessor('role_name', { header: 'Role', sortFn: 'alphanumeric' }),
      userColumnHelper.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(RowActions, {
            inputs: {
              actions: this.session.can('manage_users')
                ? [
                    { label: 'Edit', run: () => this.openEditUser(row.original) },
                    { label: 'Delete', variant: 'destructive' as const, run: () => this.pendingUser.set(row.original) },
                  ]
                : [],
            },
          }),
      }),
    ]);
  });

  readonly roleColumns = computed(() => {
    this.session.permissions();
    return roleColumnHelper.columns([
      roleColumnHelper.accessor('name', { header: 'Name', sortFn: 'alphanumeric' }),
      roleColumnHelper.accessor((row) => (row.require_2fa ? 'Required' : 'Optional'), {
        id: 'require_2fa',
        header: '2FA',
        sortFn: 'alphanumeric',
      }),
      roleColumnHelper.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          flexRenderComponent(RowActions, {
            inputs: {
              actions: this.session.can('manage_roles')
                ? [
                    { label: 'Edit', run: () => this.openEditRole(row.original) },
                    { label: 'Delete', variant: 'destructive' as const, run: () => this.pendingRole.set(row.original) },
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
    return [...groups.entries()];
  });

  constructor() {
    void this.load();
  }

  openAddUser(): void {
    this.editingUserId.set(null);
    this.name.set('');
    this.email.set('');
    this.password.set('');
    this.roleId.set('');
    this.apiKey.set('');
    this.userOpen.set(true);
  }

  openEditUser(user: UserRow): void {
    this.editingUserId.set(user.id);
    this.name.set(user.name);
    this.email.set(user.email);
    this.password.set('');
    this.roleId.set(user.role_id ? String(user.role_id) : '');
    this.apiKey.set('');
    this.userOpen.set(true);
  }

  async saveUser(event: Event): Promise<void> {
    event.preventDefault();
    try {
      const id = this.editingUserId();
      const role = this.roleId() ? Number(this.roleId()) : undefined;
      if (id) {
        await this.api.updateUser(id, {
          name: this.name(),
          email: this.email(),
          password: this.password() || undefined,
          role_id: role,
        });
      } else {
        await this.api.createUser({
          name: this.name(),
          email: this.email(),
          password: this.password(),
          role_id: role,
        });
      }
      this.userOpen.set(false);
      toast.success('User saved');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async regenKey(id: number): Promise<void> {
    const result = await this.api.regenerateApiKey(id);
    this.apiKey.set(result.api_key);
    toast.success('API key regenerated');
  }

  openAddRole(): void {
    this.editingRoleId.set(null);
    this.roleName.set('');
    this.roleDescription.set('');
    this.require2fa.set(false);
    this.permissionIds.set([]);
    this.roleOpen.set(true);
  }

  openEditRole(role: RoleRow): void {
    this.editingRoleId.set(role.id);
    this.roleName.set(role.name);
    this.roleDescription.set(role.description || '');
    this.require2fa.set(!!role.require_2fa);
    this.permissionIds.set((role.permissions ?? []).map((permission) => permission.id));
    this.roleOpen.set(true);
  }

  togglePerm(id: number, checked: boolean): void {
    this.permissionIds.update((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id),
    );
  }

  async saveRole(event: Event): Promise<void> {
    event.preventDefault();
    const body = {
      name: this.roleName(),
      description: this.roleDescription(),
      require_2fa: this.require2fa(),
      permission_ids: this.permissionIds(),
    };
    try {
      const id = this.editingRoleId();
      if (id) await this.api.updateRole(id, body);
      else await this.api.createRole(body);
      this.roleOpen.set(false);
      toast.success('Role saved');
      await this.load();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async confirmDeleteUser(): Promise<void> {
    const user = this.pendingUser();
    if (!user) return;
    await this.api.deleteUser(user.id);
    await this.load();
  }

  async confirmDeleteRole(): Promise<void> {
    const role = this.pendingRole();
    if (!role) return;
    await this.api.deleteRole(role.id);
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      const [users, roles] = await Promise.all([this.api.users(), this.api.roles()]);
      this.users.set(users);
      this.roles.set(roles);
      if (this.session.can('manage_roles')) {
        this.permissions.set(await this.api.permissions().catch(() => []));
      }
      this.error.set('');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
