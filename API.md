# IPAM API v3

All endpoints are JSON under `/api/v3`. Requests to `/api/v2` are served by the same handlers, so existing scripts keep working. The Angular app uses **session cookies** (`credentials: include`); automation uses **workspace API keys** (`X-API-Key`, `Authorization: Bearer`, or `?api_key=`). A key is not tied to a user. It has its own role, and every request is limited to that role's permissions.

## Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v3/auth/login` | `{ email, password }` → `{ ok }` or `{ requires_2fa }` / `{ requires_setup }` |
| POST | `/api/v3/auth/verify-2fa` | `{ code, use_backup? }` |
| POST | `/api/v3/auth/setup-2fa` | `{ action: "generate" \| "verify", code? }` |
| POST | `/api/v3/auth/logout` | Clear session |
| GET | `/api/v3/auth/me` | User, permissions, org branding |

## Account

| Method | Endpoint |
|--------|----------|
| GET | `/api/v3/account` |
| POST | `/api/v3/account/change-password` |
| POST | `/api/v3/account/disable-2fa` |
| POST | `/api/v3/account/regenerate-backup-codes` |

## List response format

List endpoints return `{ "items": [...] }`. Exceptions:

- **Audit log** — `{ "items": [...], "total": N }` (supports pagination)
- **Devices by tag** — `{ "items": [...], "meta": { "tag_name", "count" } }`
- **Single resources** (device, subnet, rack) — flat object, not wrapped in `items`

## Core resources

| Resource | Endpoints |
|----------|-----------|
| Dashboard | `GET /api/v3/dashboard` |
| Search | `GET /api/v3/search?q=` |
| Devices | CRUD + `/ips`, `/tags`, `/ip-history`, `/custom-fields` |
| Subnets | CRUD + `/available-ips`, `/next_free_ip`, `/export`, `/dhcp`, `/custom-fields` |
| IP addresses | `PATCH /api/v3/ip-addresses/{id}` (notes) |
| IP history | `GET /api/v3/ips/{ip}/history` |
| Tags | CRUD + device tag assign/remove |
| Racks | CRUD + `/devices`, `/export` |
| Custom fields | CRUD + `POST /custom-fields/reorder` |
| Audit | `GET /audit`, `GET /audit/actions`, `GET /audit/export` |
| Users & roles | CRUD |
| API keys | `GET/POST /api-keys`, `PUT/DELETE /api-keys/{id}`, `POST /api-keys/{id}/regenerate` |
| MCP | `POST /mcp` (JSON-RPC, permission `use_mcp`) |
| Permissions | `GET /permissions` |
| Bulk | `POST /bulk/assign-ips`, `/create-devices` (`devices: [{ name, ip? }]`, or legacy `names`), `/assign-tags`, `/export-subnets` |
| IP check | `GET /ips/availability?ip=` returns `{ free, reason? }` |

### Subnet IP helpers

- `GET /api/v3/subnets/{id}/available-ips` — unassigned IPs outside DHCP pools
- `GET /api/v3/subnets/{id}/next_free_ip` — first available IP (also excludes DHCP pools)

### Changing a subnet's CIDR

`PUT /api/v3/subnets/{id}` with a `cidr` also moves the subnet's addresses and DHCP pool to that range, in one transaction. Assignments, hostnames and notes stay with their address.

- A range that overlaps the old one (a prefix length change) keeps each address as it is.
- Any other range keeps each address's position in it, so `10.0.0.1` becomes `10.1.0.1`.
- The request fails with `400` and changes nothing if an address that is assigned or has notes, or either end of the DHCP pool, does not fit in the new range.

Sending the current `cidr` repairs a subnet whose addresses do not match it.

### Audit query parameters

| Param | Description |
|-------|-------------|
| `limit` | Page size (default 100) |
| `offset` | Offset for pagination (default 0) |
| `user` | Filter by user name (partial match) |
| `action` | Exact action match (see `GET /audit/actions` for values) |
| `from` | Start date (`YYYY-MM-DD`) |
| `to` | End date (`YYYY-MM-DD`) |

Export (`GET /audit/export`) accepts the same filter params.

See route handlers in `internal/server` for required permissions and request bodies.

## Example

```bash
curl -H "X-API-Key: YOUR_KEY" https://host/api/v3/devices
curl -c cookies.txt -X POST -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"password"}' \
  https://host/api/v3/auth/login
```
