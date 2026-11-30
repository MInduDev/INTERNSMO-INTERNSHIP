# Vercel + Neon deployment

This repository is a monorepo with a Next.js frontend and a NestJS API. Deploy the frontend to Vercel, keep the API on a persistent container host, and use Neon for PostgreSQL. The API currently requires Redis for rate limits and BullMQ workers; it also runs background processors. A Vercel deployment of the frontend alone does not run those backend services.

## 1. Provision the services

Create these services before deploying:

1. A Neon PostgreSQL project and database. In Neon, open **Connect**, select the production branch/database/role, and copy both connection strings:
   - Pooled connection string (hostname contains `-pooler`) for the API's `DATABASE_URL`.
   - Direct connection string (hostname has no `-pooler`) for `DIRECT_URL` and Prisma migrations.
2. A managed Redis service with TLS support. The backend uses Redis for queues, rate limiting, and health checks; set `REDIS_URL` to the provider's `rediss://` URL when TLS is required.
3. A persistent Docker host for the backend. For an EC2 host using Neon and Upstash, use [`compose.ec2.yaml`](../compose.ec2.yaml); it runs the backend container behind Caddy HTTPS and does not start local PostgreSQL, Redis, or a frontend. Use the health check path `/api/v1/health/ready` and port `3001` internally.
4. A Vercel project connected to this repository.

## 2. Configure the Vercel frontend

In Vercel, import the repository and set **Root Directory** to the frontend directory. For the GitHub repository shared for this project, whose project is in `Assignment-2`, use `Assignment-2/apps/frontend`. If you move MedCore to its own repository, use `apps/frontend`. Keep the Next.js framework preset and default build/output settings. The frontend's `next.config.ts` already proxies `/api/v1/*` and `/socket.io/*` to `BACKEND_INTERNAL_URL`.

Add these Vercel environment variables for **Production** and **Preview** as needed:

| Variable | Value |
|---|---|
| `BACKEND_INTERNAL_URL` | Public HTTPS origin of the deployed API, e.g. `https://medcore-api.example.com` (no trailing slash) |
| `NEXT_PUBLIC_API_URL` | `/api/v1` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google OAuth web client ID, only if Google sign-in is enabled |

Set `BACKEND_INTERNAL_URL` before the Vercel build because Next.js reads it while generating rewrites. Browser requests stay same-origin through the Vercel proxy, including refresh-cookie requests and Socket.IO traffic. If you use a custom Vercel domain, redeploy after adding it to the API's `CORS_ORIGINS` setting.

Vercel's Git integration will build and deploy the frontend when commits reach the configured production branch. No Vercel account credentials or database secrets belong in this repository. GitHub Actions only discovers workflows under the Git repository's root `.github/workflows/`. The project-local `Assignment-2/.github/workflows/ci.yml` is retained for a standalone MedCore repository; in the shared assignments repository, `.github/workflows/medcore-assignment2.yml` runs the CI from `Assignment-2` and only triggers for changes to that assignment.

## 3. Configure the backend container

Set the following backend service environment variables. Store sensitive values in the host's secret settings:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_PORT` | `3001`, unless the host requires another port |
| `DATABASE_URL` | Neon **pooled** connection string; keep `sslmode=require` |
| `DIRECT_URL` | Neon **direct/unpooled** connection string; used by Prisma CLI migrations |
| `REDIS_URL` | Managed Redis URL, usually `rediss://...` when TLS is enabled |
| `JWT_ACCESS_SECRET` | Independently generated random 32-byte-or-longer value encoded as hex |
| `JWT_REFRESH_SECRET` | A different independently generated random 32-byte-or-longer value encoded as hex |
| `CLINICAL_ENCRYPTION_KEY` | Stable secret of at least 32 bytes; preserve it and back it up securely |
| `CLINICAL_ENCRYPTION_KEY_VERSION` | `1` for the initial key |
| `CORS_ORIGINS` | Exact frontend origin(s), comma-separated, e.g. `https://medcore.vercel.app,https://hms.example.com` |
| `WEB_APP_URL` | Canonical frontend HTTPS URL |
| `TRUST_PROXY_HOPS` | Set to the actual trusted proxy count for the chosen backend host; confirm its forwarded-header behavior |

Configure integrations such as SMTP, S3, Google OAuth, Twilio, and Razorpay only when they are enabled. Do not copy the local `.env` file into Vercel or a public repository.

## 4. Apply Neon migrations

Run migrations against the intended Neon production branch before routing real traffic to the new API. From the repository root in PowerShell:

```powershell
$env:DIRECT_URL = "<Neon direct connection string>"
Push-Location apps/backend
npx prisma migrate deploy --schema prisma/schema.prisma
Pop-Location
Remove-Item Env:DIRECT_URL
```

Do not run `prisma migrate dev` against production. Review `docs/DELIVERY_READINESS.md` and the migration history before using a shared or patient-data database. Back up the Neon branch before the first production migration and test restoring that backup.

## 5. Verify deployment

After deploying both services:

1. Open the Vercel frontend and check `/login`.
2. Check the API through the frontend proxy at `/api/v1/health/ready`; it should report both PostgreSQL and Redis as ready.
3. Verify login, refresh-cookie renewal, WebSocket notifications, email jobs, and all enabled provider integrations on a staging tenant.
4. Confirm Preview deployments use a non-production Neon branch and separate secrets. Never point untrusted Preview builds at production patient data.

This config guide prepares the repository for the topology above; it does not claim a Vercel, Neon, Redis, or API-host deployment has already been created. Vercel and Neon project settings, service credentials, DNS, and the backend container host must be configured in their respective accounts.

## References

- [Vercel monorepos](https://vercel.com/docs/monorepos)
- [Neon with Prisma](https://www.prisma.io/docs/orm/v6/overview/databases/neon)
- [Vercel function limits](https://vercel.com/docs/functions/limitations)
