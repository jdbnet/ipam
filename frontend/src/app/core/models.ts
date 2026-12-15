export interface OrgBranding {
  name: string;
  logo: string;
  accent_color?: string;
}

export interface MeResponse {
  logged_in: boolean;
  app_version?: string;
  org?: OrgBranding;
  user?: { id: number; name: string; email: string };
  permissions?: string[];
}

export interface Device {
  id: number;
  name: string;
  description?: string;
  ip_addresses?: IpOnDevice[];
  tags?: Tag[];
  custom_fields?: Record<string, unknown>;
}

export interface IpOnDevice {
  id: number;
  ip: string;
  hostname?: string;
  subnet_id?: number;
  subnet_name?: string;
  cidr?: string;
  site?: string;
  notes?: string;
}

export interface Subnet {
  id: number;
  name: string;
  cidr: string;
  site?: string;
  vlan_id?: number | null;
  vlan_description?: string | null;
  vlan_notes?: string | null;
  sort_order?: number;
  utilization?: number;
  total_ips?: number;
  used_ips?: number;
  custom_fields?: Record<string, unknown>;
  ip_addresses?: SubnetIp[];
}

export interface SubnetsResponse {
  items: Subnet[];
  site_order: string[];
}

export interface SubnetIp {
  id: number;
  ip: string;
  hostname?: string;
  device_id?: number;
  device_name?: string;
  notes?: string;
}

export interface Tag {
  id: number;
  name: string;
  color?: string;
  description?: string;
}

export interface Rack {
  id: number;
  name: string;
  site: string;
  height_u: number;
  used_u?: number;
  percent_full?: number;
  devices?: RackDevice[];
  site_devices?: { id: number; name: string; description?: string }[];
}

export interface RackDevice {
  id: number;
  position_u: number;
  side: string;
  device_id?: number;
  device_name?: string;
  nonnet_device_name?: string;
}

export interface AuditEntry {
  id: number;
  user_name?: string;
  action: string;
  details?: string;
  timestamp?: string;
}

export interface ApiKeyRow {
  id: number;
  name: string;
  role_id: number | null;
  role_name?: string;
  hint: string;
  created_at: string;
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  role_id?: number;
  role_name?: string;
}

export interface PermissionRow {
  id: number;
  name: string;
  category?: string;
}

export interface RoleRow {
  id: number;
  name: string;
  description?: string;
  require_2fa?: boolean;
  permissions?: PermissionRow[];
}

export interface CustomFieldDef {
  id: number;
  entity_type: string;
  name: string;
  field_key: string;
  field_type: string;
  required?: boolean;
  display_order?: number;
  default_value?: string;
  help_text?: string;
  validation_rules?: { select_options?: string[] };
}

export interface DashboardStats {
  total_ips: number;
  used_ips: number;
  available_ips: number;
  utilization_percent: number;
  subnet_count: number;
  alerting_subnets: number;
  device_count: number;
}

export interface SubnetOverview {
  id: number;
  name: string;
  cidr: string;
  site: string;
  vlan_id?: number;
  utilization: number;
  available: number;
  status: 'active' | 'alerting';
}

export interface SearchHit {
  id: number;
  name?: string;
  cidr?: string;
  site?: string;
  ip?: string;
  hostname?: string;
  subnet_id?: number;
}

export interface SearchResults {
  subnets: SearchHit[];
  ips: SearchHit[];
  devices: SearchHit[];
  tags: SearchHit[];
  racks: SearchHit[];
  sites: string[];
}

export interface AccountProfile {
  totp_enabled?: boolean;
  role_requires_2fa?: boolean;
  backup_codes?: string[];
  name?: string;
  email?: string;
}

export interface DhcpPool {
  start_ip: string;
  end_ip: string;
  excluded_ips?: string;
}

export interface AuthResult {
  ok?: boolean;
  requires_2fa?: boolean;
  requires_setup?: boolean;
}
