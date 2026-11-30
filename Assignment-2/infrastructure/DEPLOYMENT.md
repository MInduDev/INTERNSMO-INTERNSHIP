# Deployment configuration

## Local development

Use the default Compose profile:

```powershell
docker compose --file compose.yaml --file compose.dev.yaml up
```

The local Nginx service remains HTTP-only and bound to `127.0.0.1`. It does not require certificates. `TRUST_PROXY_HOPS` defaults to `0`, so direct local requests cannot supply trusted proxy headers.

## Production Compose deployment

`compose.production.yaml` is the production-oriented, image-based stack. It runs the backend and frontend from published images, does not mount source code, does not publish PostgreSQL or Redis ports, and exposes only Nginx on ports 80/443. PostgreSQL and Redis use persistent named volumes on a private network; the backend can reach external SMTP, payment, SMS and object-storage providers.

The CI workflow validates pushes and pull requests. After a successful validation on `main` or a `v*` release tag, it publishes backend and frontend images to GitHub Container Registry (GHCR). The deployment host needs permission to pull those packages. Set `IMAGE_NAMESPACE` to the lowercase `ghcr.io/<owner>/<repository>` path and use the published `sha-<short-commit>` tag in `.env.production` for repeatable releases.

On the deployment host:

1. Point the deployment hostname to the host, allow inbound TCP 80/443, and provision a publicly trusted certificate. The certificate directory must contain `fullchain.pem` and `privkey.pem` before Compose starts.
2. Copy `.env.production.example` to `.env.production`. Set the hostname, certificate path, image namespace/tag, database and Redis credentials, and independent JWT and clinical-encryption keys. Use URL-safe random characters for PostgreSQL and Redis passwords because Compose builds their connection URLs. Keep the file private and outside source control.
3. Log in to GHCR with a token that has package read access if the images are private.
4. Pull images and apply database migrations, then bootstrap the first platform administrator once:

   ```powershell
   docker compose --env-file .env.production --file compose.production.yaml pull
   docker compose --env-file .env.production --file compose.production.yaml --profile ops run --rm migrate
   docker compose --env-file .env.production --file compose.production.yaml --profile ops run --rm bootstrap
   docker compose --env-file .env.production --file compose.production.yaml up -d
   docker compose --env-file .env.production --file compose.production.yaml ps
   ```

5. Confirm the public HTTPS URL, Swagger at `/api/docs`, secure cookies, email/provider integrations and WebSocket notifications. Back up PostgreSQL and the clinical-encryption key through a separately tested, access-controlled process.

The Compose database volume is persistent, but the repository does not configure automated off-host backups, managed database failover, certificate renewal, or a remote deployment runner. For real patient data, provision and test those operational controls first. This repository prepares image publication and the host Compose stack; it does not claim that any cloud deployment has already happened.

## EC2 backend with Vercel, Neon and Upstash

Use `compose.ec2.yaml` when the frontend remains on Vercel and PostgreSQL/Redis are managed by Neon and Upstash. It runs only the backend image and Caddy; it does not start a local frontend, PostgreSQL, or Redis. Caddy obtains and renews HTTPS certificates automatically, so `API_DOMAIN` must resolve to this EC2 instance and inbound TCP 80/443 must be allowed. Keep SSH restricted to your current IP. Store the real environment file as `.env.ec2` on the host with mode `600`; start from `.env.ec2.example` and never commit the real file.

Set `IMAGE_NAMESPACE=ghcr.io/mindudev/internsmo-internship` and `IMAGE_TAG` to the `sha-<short-commit>` tag published by GitHub Actions. Set `DATABASE_URL` to Neon's pooled URL, `DIRECT_URL` to its direct URL, and `REDIS_URL` to the Upstash TLS URL. Set `CORS_ORIGINS` and `WEB_APP_URL` to the Vercel frontend origin. If the GHCR package is private, log in with a GitHub token that has `read:packages` access.

On EC2, from the directory containing the Compose file and `.env.ec2`:

```bash
sudo docker compose --env-file .env.ec2 --file compose.ec2.yaml pull
sudo docker compose --env-file .env.ec2 --file compose.ec2.yaml --profile ops run --rm migrate
sudo docker compose --env-file .env.ec2 --file compose.ec2.yaml --profile ops run --rm bootstrap
sudo docker compose --env-file .env.ec2 --file compose.ec2.yaml up -d
sudo docker compose --env-file .env.ec2 --file compose.ec2.yaml ps
```

Then set the Vercel frontend's `BACKEND_INTERNAL_URL` to `https://<API_DOMAIN>` and redeploy the frontend. Verify `https://<API_DOMAIN>/api/v1/health/ready` before switching traffic. The EC2 public IPv4 address can change after stop/start; use a stable address and update the API DNS record if it changes.

## Production HTTPS configuration

`infrastructure/nginx.production.conf.template` redirects HTTP to HTTPS and serves HTTPS using externally provisioned certificate files. No certificate, private key, domain, or secret is included in this repository.

The production Compose stack mounts this template and routes it to the production-built frontend and backend services. The default `compose.yaml` remains a local development stack: its backend runs `start:dev` with a source mount. Do not use its `nginx-production` profile as the deployment stack.

Before enabling HTTPS in that approved topology:

1. Provision a publicly trusted certificate for the deployment hostname using the organization's certificate authority or an approved ACME client.
2. Provide the full chain as `fullchain.pem` and the matching private key as `privkey.pem` in a host directory readable by Docker. Restrict key access to the deployment operator and Docker host.
3. Set `PUBLIC_HOST` to the certificate hostname and `TLS_CERT_DIR` to that directory. Set `NODE_ENV=production`, `TRUST_PROXY_HOPS=1`, `CORS_ORIGINS` to the exact HTTPS frontend origin(s), and `WEB_APP_URL`/`NEXT_PUBLIC_API_URL` to the HTTPS deployment URLs.
4. Keep `NGINX_HTTP_BIND_ADDRESS` and `NGINX_HTTPS_BIND_ADDRESS` at `0.0.0.0` only when this Nginx instance is the public edge. If another trusted proxy/load balancer is in front, bind Nginx privately, configure the trusted hop count for the actual topology, and ensure the edge overwrites forwarded headers.
5. Start the production stack only after the image tags, certificate files, and deployment environment are present.
6. Renew certificates through the approved certificate authority/ACME process and reload Nginx after renewal. Monitor expiry and verify renewal before relying on automatic rotation.

The backend sets secure refresh cookies when `NODE_ENV=production`. Express trusts only the configured number of proxy hops; the production Nginx template overwrites forwarded client-IP/protocol headers for its single-hop topology. CORS remains an explicit allow-list. The template forwards Socket.IO upgrade headers and applies HSTS and browser security headers.

This configuration has not been deployed or tested against real certificates. A production-readiness claim requires an authorized staging test of certificate chain/hostname validation, HTTP redirect, HTTPS response headers, secure-cookie attributes, client-IP handling, CORS, API routing, and WebSocket upgrade/reconnect behavior. CSP policy must be validated against the deployed Next.js assets before it is enforced.

## Security provisioning and rate limits

The backend validates that `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are distinct hexadecimal values containing at least 32 bytes each. Generate them independently on a trusted provisioning host using Node.js `crypto.randomBytes(32).toString('hex')`, store them in the deployment secret manager, and inject them only at runtime. This format check does not prove that the deployed values were generated randomly; provisioning records must be independently verified.

Redis enforces a combined 100-request/15-minute authentication limit per client IP and a 1000-request/one-minute API limit per client IP. `TRUST_PROXY_HOPS` must match the actual trusted proxy topology; the application must not trust client-supplied forwarding headers from untrusted hops.

Only `POST /api/v1/auth/refresh` requires the signed CSRF token in both the `medcore_csrf` SameSite=Strict cookie and `X-CSRF-Token` header. The frontend keeps the token for refresh and restores it from the same-origin cookie when needed; bearer-authorized API mutations do not use cookie-based CSRF checks.

The repository does not establish a production hostname or certificate provisioning/renewal, and no authorized staging verification has been run. Production HTTPS remains unverified until those deployment-specific checks pass.

Automated system audit writes use the stable `SYSTEM` principal. Their IP is populated from PostgreSQL's `inet_client_addr()` for the database connection; if the database cannot provide the genuine originating service address, the audit row retains the SYSTEM actor and leaves IP null rather than recording a placeholder. Verify database proxy/network behavior in the target deployment.

## Phase 4 Section 10 status

| Requirement | Repository status |
|---|---|
| S10-02 HTTPS enforcement | **Blocked for production verification.** The Nginx template redirects HTTP to HTTPS, but there is no approved production topology, hostname, certificate provisioning, or authorized staging verification. |
| S10-03 JWT secrets | **Code control implemented; deployment evidence outstanding.** Validation requires distinct secrets of at least 32 bytes represented as hex. Runtime provisioning records must establish how deployed values were generated. |
| S10-05 rate limiting | **Implemented.** Redis enforces 100 authentication requests per 15 minutes per client IP and 1000 API requests per minute per client IP. |
| S10-10 CSRF | **Implemented for refresh only.** `POST /auth/refresh` requires the signed cookie-and-header token; bearer-authorized API mutations are not subjected to cookie-based CSRF checks. |
| S10-12 audit attribution | **Implemented in application and database controls.** Nurse reassignment emits UPDATE/CREATE events; bootstrap and expiry audit events use the non-interactive SYSTEM principal. An expiry movement's `actorUserId` remains null under the existing tenant-scoped inventory constraint, while its audit event identifies SYSTEM. Actual service IP is recorded when PostgreSQL supplies it; production network behavior remains to be verified. |

## CI verification boundaries

Required CI checks include backend/frontend typecheck, lint, unit tests and builds, plus migration-backed PostgreSQL/Redis bed-assignment and tenant integration tests in ephemeral services. Authenticated browser tests remain an environment-dependent release check until approved stable role fixtures and a browser runner are available; they are not reported as passing by this workflow.
