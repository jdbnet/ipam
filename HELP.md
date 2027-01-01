## Configuration

### Environment Variables

- `MYSQL_HOST`: MySQL/MariaDB host, optionally with a port. SQLite is used when this is unset
- `SQLITE_PATH`: SQLite database file (default: `data/ipam.db`)
- `MYSQL_USER`: Database user (default: user)
- `MYSQL_PASSWORD`: Database password (default: password)
- `MYSQL_DATABASE`: Database name (default: ipam)
- `SECRET_KEY`: Session signing key (**required**; IPAM will not start if it is unset or left as `changeme` or `your_secret_key`)
- `PORT`: HTTP port (default: 5000)
- `NAME`: Organisation name displayed in header (default: none, shown as IPAM)
- `LOGO_PNG`: URL or path to organisation logo (default: JDB-NET logo)
- `SSO_ENABLED`: Set to `true` to enable OpenID Connect login
- `SSO_ISSUER_URL`: OIDC issuer URL
- `SSO_CLIENT_ID`: OIDC client id
- `SSO_CLIENT_SECRET`: OIDC client secret

When SSO is enabled, the redirect URI is `{public base}/sso/callback`. Behind a reverse proxy, send `X-Forwarded-Proto` and `X-Forwarded-Host` (the first value, if comma-separated) so that URI matches the public site.

### Database Setup

The application creates the database schema on first run. It uses MySQL or MariaDB when `MYSQL_HOST` is set, and SQLite otherwise. 
Data is not copied between the two.

#### SQLite

Nothing to set up. The database is `data/ipam.db`, relative to the working directory (`/app/data/ipam.db` in the container), 
or the file named by `SQLITE_PATH`. In Docker, mount a volume at `/app/data`. The container runs as user `65532`, so a host 
directory mounted there must be writable by that user; a named volume needs no changes.

Keep the file on local storage, not a network share, and run one instance of IPAM against it.

To back up, stop IPAM and copy the whole directory, including any `ipam.db-wal` and `ipam.db-shm` files:

```bash
docker stop ipam
docker cp ipam:/app/data ./ipam-backup
docker start ipam
```

#### MySQL or MariaDB

Ensure the database and user exist with appropriate permissions:

```sql
CREATE DATABASE ipam;
CREATE USER 'ipam'@'%' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON ipam.* TO 'ipam'@'%';
FLUSH PRIVILEGES;
```

### Upgrading from v1.x

See [v1-to-v2-breaking-changes.md](v1-to-v2-breaking-changes.md) for removed features, route changes, and automatic database migrations. 
Back up your database before upgrading.

## Usage

### First Login

1. Access the web interface at `http://your-server:5000`
2. Log in with the default credentials:
   - Email: `admin@example.com`
   - Password: `password`
3. **Change the default password immediately** via the Users page

### Managing Subnets

1. Navigate to **Subnet Management** from the main menu (`/subnets/manage`)
2. Click **Add Subnet** and fill in:
   - **Name**: Friendly name for the subnet (e.g., "Office LAN")
   - **CIDR**: Subnet in CIDR notation (e.g., `192.168.1.0/24`)
   - **Site**: Site/location identifier
3. The system automatically generates all IP addresses in the subnet

To change the CIDR later, edit the subnet. Addresses and the DHCP pool move with it, keeping their assignments and notes: `192.168.1.10` becomes `192.168.2.10`. If you only change the prefix length, addresses stay as they are. The change is refused if an address in use or the DHCP pool would not fit.

If a subnet's addresses do not match its CIDR (versions that did not move them left them behind), open **Edit** on the subnet and save it without changes.

### Adding Devices

1. Navigate to "Devices" from the main menu
2. Click "Add Device"
3. Enter device name (and optional description)
4. Click "Create Device"

### Assigning IP Addresses to Devices

1. Open a device from the Devices page
2. Select a subnet and available IP address
3. Click "Assign IP" - the hostname is automatically updated

### Configuring DHCP Pools

1. Open a subnet from the dashboard or subnet list
2. Click **DHCP** to open the DHCP pool modal
3. Set the start and end IP addresses
4. Optionally specify excluded IPs (comma-separated)
5. IPs within the pool range are automatically marked as "DHCP"

### Managing Racks

1. Navigate to "Racks" from the main menu
2. Click "Add Rack" and specify:
   - **Name**: Rack identifier
   - **Site**: Site location
   - **Height**: Rack height in U units
3. Open a rack to assign devices to specific U positions (front or back)

### Device Tagging

1. **Managing Tags** (requires `add_tag` / `edit_tag` / `delete_tag` permissions):
   - Navigate to **Tags** from the main menu
   - Create tags with custom colours and descriptions
   - Edit or delete existing tags as permitted by your role

2. **Assigning Tags to Devices**:
   - Open any device from the Devices page
   - Use the tag assignment dropdown to add multiple tags
   - Remove tags by clicking the × button next to the tag name

3. **Filtering by Tags**:
   - Use the tag filter dropdown on the Devices page to view devices with specific tags
   - Tags appear as colored badges throughout the interface for easy identification

### Audit Log

View changes in **Audit Log**. Filter by user name, action type, and date range. Export filtered results to CSV.

### Exporting Data

- **Subnet CSV**: Click "Export CSV" on any subnet page to download IP addresses with hostnames
- **Rack CSV**: Click "Export CSV" on any rack page to download rack layout information

### Role-Based Access Control

The system uses a granular role-based access control (RBAC) system to manage user permissions:

1. **Default Roles**:
   - **Admin**: Full access to all features including user and role management
   - **User**: Can view and manage most features (devices, subnets, racks, etc.) but cannot manage users or roles
   - **View Only**: Read-only access to view pages but cannot make any changes

2. **Custom Roles**: Administrators can create custom roles with specific permission sets from the Users page

3. **Permission Granularity**: Permissions are organized into categories:
   - View permissions (access to pages)
   - Device Management (add, edit, delete devices)
   - Network Management (subnet operations)
   - Rack Management (rack operations)
   - DHCP Configuration
   - Administration (user and role management)

4. **User Management**: Navigate to the Users page to:
   - Create and manage users
   - Assign roles to users
   - Create custom roles with specific permissions

API keys are not attached to users. Create them on the Settings page and give each key a role. The same role list is edited under Users.

### REST API

Programmatic access uses **`/api/v3`**. `/api/v2` still works and is served as v3. The browser SPA uses session cookies; automation uses API keys via:

- `X-API-Key` header
- `Authorization: Bearer <api_key>` header
- `?api_key=<api_key>` query parameter

A key runs with the permissions of the role you assigned when you created or edited it. The secret is shown only when the key is created or regenerated, and only its SHA-256 hash is stored.

Full endpoint reference: [API.md](API.md)

### MCP server

The same API keys can connect an MCP client to `POST /mcp`. The key's role must include **Connect to the MCP server** (`use_mcp`). Each tool also checks the role's normal view permissions, so a key that can open the MCP server still cannot list subnets unless it has `view_subnet`.

Tools: `list_subnets`, `get_subnet`, `list_devices`, `search`.

```json
{
  "mcpServers": {
    "ipam": {
      "url": "https://your-server:5000/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_KEY"
      }
    }
  }
}
```

```bash
# List devices
curl -H "X-API-Key: YOUR_KEY" https://your-server:5000/api/v3/devices

# Session login (browser-style)
curl -c cookies.txt -X POST -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"password"}' \
  https://your-server:5000/api/v3/auth/login
```

## Kubernetes Deployment

Example deployment manifest:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ipam
  namespace: ipam
spec:
  replicas: 1
  template:
    spec:
      containers:
      - name: ipam
        image: ghcr.io/jdbnet/ipam:latest
        ports:
        - containerPort: 5000
        env:
        - name: SECRET_KEY
          valueFrom:
            secretKeyRef:
              name: ipam-secrets
              key: secret-key
        - name: MYSQL_HOST
          value: "mysql-service"
        - name: MYSQL_USER
          value: "ipam"
        - name: MYSQL_PASSWORD
          valueFrom:
            secretKeyRef:
              name: ipam-secrets
              key: mysql-password
        - name: MYSQL_DATABASE
          value: "ipam"
```

With SQLite instead, leave out the `MYSQL_` variables, mount a persistent volume at `/app/data` and use one replica. 
Add this to the manifest so the container can write to the volume and updates never run two copies at once:

```yaml
spec:
  replicas: 1
  strategy:
    type: Recreate
  template:
    spec:
      securityContext:
        fsGroup: 65532
      containers:
      - name: ipam
        volumeMounts:
        - name: data
          mountPath: /app/data
      volumes:
      - name: data
        persistentVolumeClaim:
          claimName: ipam-data
```

## Security Notes

- **CHANGE THE DEFAULT ADMIN PASSWORD** immediately after first login
- Set `SECRET_KEY` to a strong random string (e.g., `openssl rand -hex 32`). Changing it signs everyone out
- Use strong passwords for database access
- Ensure database connections are secured (consider SSL/TLS for MySQL connections)
- Review audit logs regularly for unauthorized changes
- Limit database user permissions if possible (though CREATE/ALTER may be needed for schema initialization)
- **API Keys**: Keep API keys secure and never share them publicly. Regenerate keys if they may have been compromised
- **Role-Based Access**: Use the RBAC system to grant users only the permissions they need (principle of least privilege)
- **HTTPS**: Use HTTPS in production to protect API keys and session data in transit

## Troubleshooting

### Database Connection Issues

- `MYSQL_HOST is not set`: set it to use MySQL, or remove the other `MYSQL_` variables to use SQLite
- An empty IPAM after an update: check `MYSQL_HOST` is still set, or that the SQLite volume is still mounted at `/app/data`
- SQLite `permission denied`: the data directory must be writable by the user IPAM runs as (`65532` in the container)

For MySQL or MariaDB:

- Ensure MySQL/MariaDB is running and accessible from the container
- Check database credentials in environment variables
- Verify database and user exist with proper permissions
- Check network connectivity between container and database
- Ensure the database name matches exactly (case-sensitive on some systems)

### Application Not Starting

- Check container logs: `docker logs ipam`
- `SECRET_KEY must be set`: set it to a long random value, from `openssl rand -hex 32`
- Verify all required environment variables are set
- Ensure port 5000 is not already in use
- With MySQL or MariaDB, check that the server is reachable

### Subnet or IP Not Appearing

- Verify CIDR notation is correct (supports /24 to /32)
- Check subnet was created successfully (Subnet Management page)
- Ensure you're logged in with appropriate permissions
- Check application logs for errors

### Device IP Assignment Issues

- Verify the IP address is available (not already assigned)
- Check that the IP is not in a DHCP pool range
- Ensure the device exists and is visible in the Devices list