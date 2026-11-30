# MedCore infrastructure

## Development

Combine the root `compose.yaml` and `compose.dev.yaml` to run the development stack with PostgreSQL, Redis, Mailpit, NestJS watch mode and Next.js dev mode. Use the root `.env.example` for local placeholders. The local Nginx service binds to loopback HTTP and is not a public deployment.

```powershell
docker compose --file compose.yaml --file compose.dev.yaml up --build
```

## Production

Use the separate root `compose.production.yaml`. It runs published GHCR images, keeps PostgreSQL and Redis off host ports, and exposes Nginx with externally provisioned TLS certificates. The release and host setup steps are documented in [DEPLOYMENT.md](DEPLOYMENT.md).

`nginx.conf` is for local HTTP development. `nginx.production.conf.template` is used by the production stack for HTTPS redirection, TLS, API/WebSocket proxying, and security headers. No domain, certificate, key, or deployment secret belongs in this repository.

The production Compose file provides persistent local volumes; it does not configure off-host backups, managed database failover, certificate renewal, or automatic deployment to a cloud host. Configure and verify those operational services before storing real patient data.
