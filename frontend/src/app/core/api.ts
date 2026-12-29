import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type {
  AccountProfile,
  ApiKeyRow,
  AuthResult,
  CustomFieldDef,
  DashboardStats,
  Device,
  DhcpPool,
  MeResponse,
  PermissionRow,
  Rack,
  RoleRow,
  SearchResults,
  Subnet,
  SubnetOverview,
  SubnetsResponse,
  Tag,
  UserRow,
  AuditEntry,
} from './models';

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body: unknown = err.error;
    if (body && typeof body === 'object' && 'error' in body) {
      const message = (body as { error?: unknown }).error;
      if (typeof message === 'string' && message.trim()) return message;
    }
    if (typeof body === 'string' && body.trim()) return body;
    return err.statusText || 'Request failed';
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Request failed';
}

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  capabilities() {
    return this.get<{ sso_enabled: boolean }>('/api/v3/auth/capabilities');
  }

  startSsoLogin() {
    return this.get<{ url: string }>('/api/v3/auth/sso/login');
  }

  ssoCallback(code: string, state: string) {
    return this.post<AuthResult>('/api/v3/auth/sso/callback', { code, state });
  }

  me() {
    return this.get<MeResponse>('/api/v3/auth/me');
  }

  login(email: string, password: string) {
    return this.post<AuthResult>('/api/v3/auth/login', { email, password });
  }

  verify2fa(code: string, useBackup = false) {
    return this.post<AuthResult>('/api/v3/auth/verify-2fa', { code, use_backup: useBackup });
  }

  setup2fa(action: 'generate' | 'verify', code?: string) {
    return this.post<{ secret?: string; qr_code?: string; backup_codes?: string[] }>(
      '/api/v3/auth/setup-2fa',
      { action, code },
    );
  }

  logout() {
    return this.post<unknown>('/api/v3/auth/logout', {});
  }

  dashboard() {
    return this.get<{
      stats: DashboardStats;
      subnet_overview: SubnetOverview[];
      activity: string[];
    }>('/api/v3/dashboard');
  }

  search(q: string) {
    return this.get<SearchResults>('/api/v3/search', { q });
  }

  devices(params?: { tag?: string; site?: string }) {
    return this.get<{ items: Device[] }>('/api/v3/devices', {
      tag: params?.tag,
      site: params?.site,
    }).then((data) => data.items ?? []);
  }

  device(id: number) {
    return this.get<Device>(`/api/v3/devices/${id}`);
  }

  createDevice(body: { name: string; description?: string }) {
    return this.post<Device>('/api/v3/devices', body);
  }

  updateDevice(id: number, body: { name: string; description?: string }) {
    return this.put<Device>(`/api/v3/devices/${id}`, body);
  }

  deleteDevice(id: number) {
    return this.del(`/api/v3/devices/${id}`);
  }

  assignIp(deviceId: number, ipId: number) {
    return this.post(`/api/v3/devices/${deviceId}/ips`, { ip_id: ipId });
  }

  removeIp(deviceId: number, ipId: number) {
    return this.del(`/api/v3/devices/${deviceId}/ips/${ipId}`);
  }

  deviceIpHistory(deviceId: number) {
    return this.get<{ items: { ip?: string; hostname?: string; timestamp?: string; action?: string }[] }>(
      `/api/v3/devices/${deviceId}/ip-history`,
    ).then((data) => data.items ?? []);
  }

  subnets(includeUtil = true) {
    return this.get<SubnetsResponse>(
      `/api/v3/subnets${includeUtil ? '?include=utilization' : ''}`,
    );
  }

  subnet(id: number) {
    return this.get<Subnet>(`/api/v3/subnets/${id}`);
  }

  createSubnet(body: Partial<Subnet>) {
    return this.post<Subnet>('/api/v3/subnets', body);
  }

  updateSubnet(id: number, body: Partial<Subnet>) {
    return this.put<Subnet>(`/api/v3/subnets/${id}`, body);
  }

  deleteSubnet(id: number) {
    return this.del(`/api/v3/subnets/${id}`);
  }

  reorderSubnetsLayout(body: {
    site_order: string[];
    subnets: { id: number; site: string; sort_order: number }[];
  }) {
    return this.post('/api/v3/subnets/layout', body);
  }

  availableIps(subnetId: number) {
    return this.get<{ items: { id: number; ip: string }[] }>(
      `/api/v3/subnets/${subnetId}/available-ips`,
    ).then((data) => data.items ?? []);
  }

  patchIpNotes(ipId: number, notes: string) {
    return this.patch(`/api/v3/ip-addresses/${ipId}`, { notes });
  }

  ipHistory(ip: string) {
    return this.get<{ items: { timestamp?: string; action?: string; details?: string }[] }>(
      `/api/v3/ips/${encodeURIComponent(ip)}/history`,
    ).then((data) => data.items ?? []);
  }

  subnetExportUrl(id: number) {
    return `/api/v3/subnets/${id}/export`;
  }

  tags() {
    return this.get<{ items: Tag[] }>('/api/v3/tags').then((data) => data.items ?? []);
  }

  createTag(body: Partial<Tag>) {
    return this.post('/api/v3/tags', body);
  }

  updateTag(id: number, body: Partial<Tag>) {
    return this.put(`/api/v3/tags/${id}`, body);
  }

  deleteTag(id: number) {
    return this.del(`/api/v3/tags/${id}`);
  }

  assignTag(deviceId: number, tagId: number) {
    return this.post(`/api/v3/devices/${deviceId}/tags`, { tag_id: tagId });
  }

  removeTag(deviceId: number, tagId: number) {
    return this.del(`/api/v3/devices/${deviceId}/tags/${tagId}`);
  }

  racks() {
    return this.get<{ items: Rack[] }>('/api/v3/racks').then((data) => data.items ?? []);
  }

  rack(id: number) {
    return this.get<Rack>(`/api/v3/racks/${id}`);
  }

  createRack(body: { name: string; site: string; height_u: number }) {
    return this.post('/api/v3/racks', body);
  }

  updateRack(id: number, body: { name: string; site: string; height_u: number }) {
    return this.put(`/api/v3/racks/${id}`, body);
  }

  deleteRack(id: number) {
    return this.del(`/api/v3/racks/${id}`);
  }

  addRackDevice(
    rackId: number,
    body: { position_u: number; side: string; device_id?: number; nonnet_device_name?: string },
  ) {
    return this.post(`/api/v3/racks/${rackId}/devices`, body);
  }

  removeRackDevice(rackId: number, rackDeviceId: number) {
    return this.del(`/api/v3/racks/${rackId}/devices/${rackDeviceId}`);
  }

  rackExportUrl(id: number) {
    return `/api/v3/racks/${id}/export`;
  }

  createCustomField(body: Record<string, unknown>) {
    return this.post('/api/v3/custom_fields', body);
  }

  updateCustomField(id: number, body: Record<string, unknown>) {
    return this.put(`/api/v3/custom_fields/${id}`, body);
  }

  deleteCustomField(id: number) {
    return this.del(`/api/v3/custom_fields/${id}`);
  }

  reorderCustomFields(entityType: string, fieldOrders: Record<number, number>) {
    return this.post('/api/v3/custom-fields/reorder', {
      entity_type: entityType,
      field_orders: fieldOrders,
    });
  }

  customFields(entityType: string) {
    return this.get<{ items: CustomFieldDef[] }>(`/api/v3/custom_fields/${entityType}`).then(
      (data) => data.items ?? [],
    );
  }

  patchDeviceCustomFields(deviceId: number, customFields: Record<string, unknown>) {
    return this.patch(`/api/v3/devices/${deviceId}/custom-fields`, { custom_fields: customFields });
  }

  patchSubnetCustomFields(subnetId: number, customFields: Record<string, unknown>) {
    return this.patch(`/api/v3/subnets/${subnetId}/custom-fields`, { custom_fields: customFields });
  }

  users() {
    return this.get<{ items: UserRow[] }>('/api/v3/users').then((data) => data.items ?? []);
  }

  createUser(body: { name: string; email: string; password: string; role_id?: number }) {
    return this.post('/api/v3/users', body);
  }

  updateUser(id: number, body: Record<string, unknown>) {
    return this.put(`/api/v3/users/${id}`, body);
  }

  deleteUser(id: number) {
    return this.del(`/api/v3/users/${id}`);
  }

  apiKeys() {
    return this.get<{ items: ApiKeyRow[]; roles: { id: number; name: string }[] }>('/api/v3/api-keys');
  }

  createApiKey(body: { name: string; role_id: number }) {
    return this.post<{ id: number; api_key: string }>('/api/v3/api-keys', body);
  }

  updateApiKey(id: number, body: { name: string; role_id: number }) {
    return this.put(`/api/v3/api-keys/${id}`, body);
  }

  regenerateApiKey(id: number) {
    return this.post<{ api_key: string }>(`/api/v3/api-keys/${id}/regenerate`, {});
  }

  deleteApiKey(id: number) {
    return this.del(`/api/v3/api-keys/${id}`);
  }

  roles() {
    return this.get<{ items: RoleRow[] }>('/api/v3/roles').then((data) => data.items ?? []);
  }

  createRole(body: {
    name: string;
    description?: string;
    permission_ids?: number[];
    require_2fa?: boolean;
  }) {
    return this.post('/api/v3/roles', body);
  }

  updateRole(id: number, body: Record<string, unknown>) {
    return this.put(`/api/v3/roles/${id}`, body);
  }

  deleteRole(id: number) {
    return this.del(`/api/v3/roles/${id}`);
  }

  permissions() {
    return this.get<{ items: PermissionRow[] }>('/api/v3/permissions').then(
      (data) => data.items ?? [],
    );
  }

  settings() {
    return this.get<{ org_name: string; org_logo: string; accent_color?: string }>('/api/v3/settings');
  }

  updateSettings(body: { org_name: string; org_logo: string; accent_color?: string }) {
    return this.put<{
      org_name: string;
      org_logo: string;
      accent_color?: string;
      org?: { name: string; logo: string; accent_color?: string };
    }>('/api/v3/settings', body);
  }

  audit(params: {
    limit?: number;
    offset?: number;
    user?: string;
    action?: string;
    from?: string;
    to?: string;
  } = {}) {
    return this.get<{ items: AuditEntry[]; total: number }>('/api/v3/audit', {
      limit: params.limit,
      offset: params.offset,
      user: params.user,
      action: params.action,
      from: params.from,
      to: params.to,
    });
  }

  auditActions() {
    return this.get<{ items: string[] }>('/api/v3/audit/actions').then((data) => data.items ?? []);
  }

  auditExportUrl(params: { user?: string; action?: string; from?: string; to?: string } = {}) {
    const query = new URLSearchParams();
    if (params.user) query.set('user', params.user);
    if (params.action) query.set('action', params.action);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    const text = query.toString();
    return `/api/v3/audit/export${text ? `?${text}` : ''}`;
  }

  ipAvailability(ip: string) {
    return this.get<{ free: boolean; reason?: string }>('/api/v3/ips/availability', { ip });
  }

  bulkCreateDevices(devices: { name: string; ip?: string }[]) {
    return this.post('/api/v3/bulk/create-devices', { devices });
  }

  bulkAssignTags(deviceIds: number[], tagId: number) {
    return this.post('/api/v3/bulk/assign-tags', { device_ids: deviceIds, tag_id: tagId });
  }

  account() {
    return this.get<AccountProfile>('/api/v3/account');
  }

  changePassword(current: string, next: string) {
    return this.post('/api/v3/account/change-password', {
      current_password: current,
      new_password: next,
    });
  }

  disable2fa(password: string) {
    return this.post('/api/v3/account/disable-2fa', { password });
  }

  regenerateBackupCodes(password: string) {
    return this.post<{ backup_codes: string[] }>('/api/v3/account/regenerate-backup-codes', {
      password,
    });
  }

  getDhcp(subnetId: number) {
    return this.get<{ pools?: DhcpPool[] }>(`/api/v3/subnets/${subnetId}/dhcp`);
  }

  setDhcp(subnetId: number, body: { start_ip: string; end_ip: string; excluded_ips?: string }) {
    const excluded_ips = (body.excluded_ips ?? '')
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    return this.post(`/api/v3/subnets/${subnetId}/dhcp`, {
      pools: [{ start_ip: body.start_ip.trim(), end_ip: body.end_ip.trim(), excluded_ips }],
    });
  }

  private get<T>(url: string, query?: Record<string, string | number | undefined>) {
    let params = new HttpParams();
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') params = params.set(key, String(value));
      }
    }
    return firstValueFrom(this.http.get<T>(url, { params }));
  }

  private post<T>(url: string, body: unknown) {
    return firstValueFrom(this.http.post<T>(url, body));
  }

  private put<T>(url: string, body: unknown) {
    return firstValueFrom(this.http.put<T>(url, body));
  }

  private patch<T>(url: string, body: unknown) {
    return firstValueFrom(this.http.patch<T>(url, body));
  }

  private del(url: string) {
    return firstValueFrom(this.http.delete(url));
  }
}
