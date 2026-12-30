<div align="center">
  <img src="frontend/public/favicon.svg" alt="IPAM" width="128" />

  # IPAM

  Open source IP address management for homelabs, small businesses, and IT teams.

  <p>
    <a href="https://github.com/jdbnet/ipam/blob/main/LICENSE">
      <img src="https://img.shields.io/github/license/jdbnet/ipam" alt="License" />
    </a>
  </p>

  <p>
    <a href="https://www.jdbnet.co.uk/product/ipam"><strong>☁️ Managed hosting from £8/month</strong></a>
  </p>
</div>

---

Manage subnets, IP assignments, DHCP pools, devices, and rack layout from 
a single web interface. Built with Go and Angular, deployable with a single 
Docker Compose file, on SQLite or MySQL/MariaDB.

<p align="center">
  <img src="img/screenshots/tour.webp" alt="A tour of IPAM: overview, subnets, addresses, the address map, devices and rack layout" />
</p>

## Screenshots

Click any screenshot to see it full size. All data shown is made up.

<table>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/dashboard.png"><img src="img/screenshots/dashboard.png" alt="Overview" /></a>
      <br /><sub>Overview</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/subnets.png"><img src="img/screenshots/subnets.png" alt="Subnets" /></a>
      <br /><sub>Subnets</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/subnet.png"><img src="img/screenshots/subnet.png" alt="Subnet addresses" /></a>
      <br /><sub>Subnet addresses</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/devices.png"><img src="img/screenshots/devices.png" alt="Devices" /></a>
      <br /><sub>Devices</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/device.png"><img src="img/screenshots/device.png" alt="Device detail" /></a>
      <br /><sub>Device detail</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/rack.png"><img src="img/screenshots/rack.png" alt="Rack layout" /></a>
      <br /><sub>Rack layout</sub>
    </td>
  </tr>
</table>

## Features

- **Subnet management** - CIDR subnets (/24–/32) with automatic IP generation
- **IP assignment** - Assign addresses to devices with hostname tracking and assignment history
- **DHCP pools** - Configure ranges and excluded IPs per subnet; pool addresses are kept out of manual assignment
- **Device management** - Names, descriptions, tags, custom fields, and bulk creation
- **Rack layout** - U positions with front/back face placement and non-networked entries
- **Site organisation** - Group subnets and devices by location for multi-site networks
- **Global search** - Press `/` to search subnets, IPs, devices, and racks from anywhere
- **Audit logging** - Filterable change history with CSV export
- **Role-based access control** - Granular permissions, custom roles, and enforced 2FA per role
- **Single sign-on** - Optional OpenID Connect login
- **REST API v3** - Full JSON API with session cookie and API key authentication (`/api/v2` still works)
- **MCP server** - Let an MCP client list subnets and devices and search, limited by the key's role
- **Custom fields** - Extend devices and subnets with admin-defined fields, no schema changes required
- **Organisation branding** - Set your name, logo and accent colour from Settings

## Quick start

With the built-in SQLite database, no database server is needed:

```yaml
services:
  ipam:
    image: ghcr.io/jdbnet/ipam:latest
    container_name: ipam
    restart: unless-stopped
    ports:
      - "5000:5000"
    environment:
      - SECRET_KEY=your_secret_key        # generate with: openssl rand -hex 32
    volumes:
      - ipam-data:/app/data

volumes:
  ipam-data:
```

To use MySQL or MariaDB instead, set `MYSQL_HOST`:

```yaml
services:
  ipam:
    image: ghcr.io/jdbnet/ipam:latest
    container_name: ipam
    restart: unless-stopped
    ports:
      - "5000:5000"
    environment:
      - MYSQL_HOST=your_db_host
      - MYSQL_USER=ipam
      - MYSQL_PASSWORD=your_password
      - MYSQL_DATABASE=ipam
      - SECRET_KEY=your_secret_key        # generate with: openssl rand -hex 32
```

The schema is created automatically on first run. Log in with 
`admin@example.com` / `password` and change the password immediately.

## Database

`MYSQL_HOST` decides which database is used:

- **Set** - MySQL or MariaDB. Create the database and user first; see [HELP.md](HELP.md#database-setup).
- **Not set** - SQLite, stored at `data/ipam.db` (`/app/data/ipam.db` in the container). Keep it on a volume.

If `MYSQL_USER`, `MYSQL_PASSWORD` or `MYSQL_DATABASE` is set without `MYSQL_HOST`, 
IPAM refuses to start rather than create an empty SQLite database. Data is not 
copied between the two, so changing later starts from an empty database.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `MYSQL_HOST` | No | MySQL/MariaDB host, optionally with a port. Leave unset to use SQLite |
| `MYSQL_USER` | With MySQL | Database user |
| `MYSQL_PASSWORD` | With MySQL | Database password |
| `MYSQL_DATABASE` | With MySQL | Database name |
| `SQLITE_PATH` | No | SQLite database file (default `data/ipam.db`) |
| `SECRET_KEY` | Yes | Session signing key. Use a long random string, from `openssl rand -hex 32`. IPAM will not start without one |
| `PORT` | No | HTTP port (default `5000`) |
| `NAME` | No | Organisation name, copied into Settings if none is saved there |
| `LOGO_PNG` | No | Logo URL or path, copied into Settings if none is saved there |
| `SSO_ENABLED` | No | Set to `true` to enable OpenID Connect login |
| `SSO_ISSUER_URL` | With SSO | OIDC issuer URL |
| `SSO_CLIENT_ID` | With SSO | OIDC client ID |
| `SSO_CLIENT_SECRET` | With SSO | OIDC client secret |

With SSO enabled, the redirect URI is `https://your-server/sso/callback`.

## Reset a password

```bash
docker exec -it ipam /app/ipam reset-password admin@example.com
```

## Documentation

- [HELP.md](HELP.md) - usage, roles, API keys, MCP, Kubernetes and troubleshooting
- [API.md](API.md) - REST API reference (also served at `/api/docs`)
- [v1-to-v2-breaking-changes.md](v1-to-v2-breaking-changes.md) - upgrading from v1

## Managed hosting

Don't want to run it yourself? JDB-NET offers fully managed hosting from 
**£8/month** - provisioned in under 10 minutes, no maintenance required.

[→ jdbnet.co.uk/product/ipam](https://www.jdbnet.co.uk/product/ipam)

## License

[MIT](LICENSE)