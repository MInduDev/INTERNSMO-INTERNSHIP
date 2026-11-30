# MedCore Backend

The backend is a NestJS API with Prisma/PostgreSQL, Redis/BullMQ workers, and Socket.IO notifications.

## Local development

From the repository root, copy `.env.example` to `.env`, replace its local-only passwords and JWT placeholders, then start PostgreSQL, Redis, and the API:

```powershell
Copy-Item .env.example .env
docker compose up -d --build postgres redis backend
```

PostgreSQL and Redis are available on loopback ports for local tests. The API listens on `http://localhost:3001`; readiness is `/api/v1/health/ready` and Swagger is `/api/docs`.

Install dependencies and use the root scripts for build, typecheck, lint, unit tests, and Prisma operations. Integration/E2E tests require reachable PostgreSQL and Redis using the connection settings in `.env`.

## Environment

`DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` are required. The JWT secrets must be distinct and at least 32 characters. `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, and `REDIS_PASSWORD` configure Compose; use URL-safe password characters because the connection URLs are composed from those values.

Optional settings cover CORS and logging; clinical encryption; S3-compatible private file storage; Resend email; Twilio SMS; Razorpay; and the explicit one-shot Super Admin bootstrap profile. Provider settings may remain empty for local readiness checks, but their related features require valid provider configuration.

Never commit `.env` or use example values for real patient data.

## Prisma safety

The Prisma CLI configuration is in `prisma.config.ts`. The schema and existing forward-only migration history remain in `prisma/`. Use `prisma:migrate:status` to inspect a database and `prisma:migrate:deploy` only after verifying the target database and migration state. Migrations are not applied automatically at API startup. Do not use `prisma db push` or reset a database.
