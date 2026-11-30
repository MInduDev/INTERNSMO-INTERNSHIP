# MedCore HMS Local Demo Delivery Readiness

**Updated:** 2026-11-30  
**Target selected:** Local/demo package first; Razorpay test mode and cash counter.  
**Scope source:** MedCore HMS Product Requirements Document, interpreted with the approved implementation decisions summarized in [PROJECT_REPORT.md](PROJECT_REPORT.md).

## Current state

The repository contains a working source implementation for the nine role workspaces and the primary hospital workflows: authentication, appointment scheduling and rescheduling, encounters and append-only clinical records, prescriptions, laboratory processing and approval, pharmacy stock and dispensing, billing and Razorpay/cash payments, notifications, analytics, patient portal, and tenant-scoped search. The source includes API documentation setup, database migrations, Docker Compose, Nginx configurations, and local synthetic browser fixtures.

The receptionist registration, nurse assignment and medication workflows, pharmacist dispensing, global search, and appointment rescheduling were implemented in source after older audit documents reported them as missing. The older reports remain historical; use this document for the current local-demo handoff status.

## Validation completed in this delivery pass

| Check | Result |
|---|---|
| Backend TypeScript typecheck | PASS |
| Frontend TypeScript typecheck | PASS |
| Backend ESLint | PASS |
| Frontend ESLint | PASS with existing warnings |
| Prisma schema validation | PASS |
| Prisma Client generation | PASS |
| Backend production build | PASS |
| Frontend production build | PASS; existing Next.js lockfile-root and lint warnings remain |
| Development and production Compose config | PASS with Docker Compose v5.7.1 on 2026-11-30 |
| Backend production Docker image | PASS on 2026-11-30; Prisma CLI is present in the runtime image for migrations |
| Frontend production Docker image | PASS on 2026-11-30; container returned HTTP 200 in a local smoke check |
| Production database migrations and API readiness | PASS on 2026-11-30 against disposable PostgreSQL/Redis containers; all 29 migrations applied and API readiness returned HTTP 200 |
| GitHub Actions workflow YAML | PASS on 2026-11-30; GitHub execution and GHCR publication await a repository push |
| Backend unit tests | PASS: 25 suites, 83 tests |
| Frontend component tests | PASS: 8 files, 21 tests |
| Backend Jest coverage | 36.76% statements, 22.64% branches, 31.94% functions, 40.09% lines |
| Database-backed E2E and Playwright browser tests | BLOCKED during 2026-11-29 validation when Docker was unavailable; not rerun in this packaging pass |
| Database migrations applied to demo database | NOT RUN |
| External provider / cloud behavior | NOT VERIFIED |
| Production host, DNS, TLS and deployment | NOT CONFIGURED or deployed |

Backend HTML coverage measured 36.76% statements, 22.64% branches, 31.94% functions, and 40.09% lines during the delivery pass. The generated report was removed during test-environment cleanup and must be regenerated before submission. Coverage was below the PRD's >70% overall target and 80%+ unit target. Do not treat compilation, unit/component tests, or schema validation as full workflow acceptance. Browser and database-backed gates still need to run against the isolated local demo environment before presenting the demo as verified.

## Local setup inputs

Create `.env` from `.env.example`. Keep real secrets in `.env` or a secret manager; never paste them into source control, documentation, or chat.

Generate independent secrets locally:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Generate separate values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `CLINICAL_ENCRYPTION_KEY`. Configure local PostgreSQL and Redis passwords and their corresponding URLs. Set the initial platform Super Admin identity and the internal platform hospital fields using `BOOTSTRAP_*` variables. The bootstrap password must meet the validation documented in `apps/backend/src/modules/hospitals/platform-bootstrap.service.ts`.

## Provider credentials

| Capability | Required values | Needed for local demo? |
|---|---|---|
| Email verification, password setup and email notices | Mailpit SMTP in local Docker; inspect messages at `http://localhost:8025` | Local messages are captured, not delivered externally; production requires a real SMTP relay |
| SMS OTP and SMS notices | Twilio account SID, auth token and sender number (`TWILIO_*`) | Optional unless demonstrating SMS |
| Online payments | Razorpay test key ID, key secret and webhook signing secret (`RAZORPAY_*`) | Needed for the payment sandbox flow; cash-counter collection does not need provider keys |
| Clinical attachments and reports | S3-compatible bucket, region and either AWS IAM role or access key/secret (`S3_*`) | Needed for attachment upload/download; without it, the API intentionally reports storage unavailable |
| Google patient sign-in | Google OAuth Web Client ID configured for both backend and frontend | Optional; email/password sign-in is available |
| Local database and sessions | PostgreSQL and Redis URLs/passwords | Required; local Docker services can be used |
| App and clinical encryption | Two independent JWT secrets and a clinical encryption key | Required for secure authentication and clinical reads/writes |

Stripe remains deferred under the approved owner decision, and the insurance/TPA workflow has no approved business/API design. Neither is represented as implemented. AWS, Vercel, public DNS, and TLS account credentials are not needed for the selected local/demo-first target.

## Demo data and accounts

Use the repository's isolated synthetic browser-fixture seeder and browser-test manifest for local-only accounts. The fixture path is for a disposable test database and must not be pointed at a shared or production database. The account matrix and local setup instructions are in the root `README.md`; generated passwords are stored in the ignored `.env.browser-test.local` file.

The PRD asks for at least two hospitals, eight doctors, thirty patients, and a two-week appointment history. The isolated fixture seeder now creates those target volumes in source, but the seed command has not been executed; verify the row counts before claiming that deliverable.

## Remaining work before calling the local demo release-ready

1. Obtain/configure the local `.env` inputs above without sharing secret values.
2. Apply migrations to a disposable local demo database and bootstrap the platform account.
3. Start the isolated Docker test services, apply migrations and seed the synthetic multi-hospital data; verify the PRD counts.
4. Run database-backed E2E and critical authenticated Playwright workflows; archive machine-readable results.
5. Raise coverage to the PRD targets and archive the HTML coverage report.
6. Exercise Razorpay in test mode with signed webhook delivery, email delivery, and S3 attachment access where those credentials are configured.
7. Resolve any remaining lint warnings and the Next.js multiple-lockfile root warning.
8. Record the walkthrough. Do not report a live URL for the selected local/demo target.

## Submission artifacts

- README and architecture overview: present in the repository.
- ER diagram: `ER_DIAGRAM.md`; room-to-department association is now optional and used by department occupancy analytics.
- Swagger: configured at `/api/docs` when the backend is running.
- Project report: `PROJECT_REPORT.md`.
- Video walkthrough: the required 5–8 minute recording is pending.
- Coverage results are below the PRD threshold; the HTML report must be regenerated, and verified end-to-end evidence is pending.
