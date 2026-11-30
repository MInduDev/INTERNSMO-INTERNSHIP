# MedCore HMS

MedCore is a multi-tenant hospital management system implemented as a Next.js frontend and NestJS/Prisma backend.

## Repository layout

- `apps/frontend` - Next.js role-specific workspaces and patient portal
- `apps/backend` - NestJS REST API, Prisma/PostgreSQL persistence and BullMQ workers
- `infrastructure` - Nginx, Docker and deployment configuration
- `docs` - delivery architecture, ER diagram, technical report and readiness evidence
- `compose.yaml` - development and tools services
- `compose.production.yaml` - image-based production stack
- `.env.example` - placeholder environment variable names

## Local prerequisites

- Node.js 22.12 or newer
- npm
- Docker with Docker Compose
- PostgreSQL 16
- Redis 7

## Development setup

1. Create an environment file from the placeholders:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Generate two independent JWT secrets:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Set the generated secrets and local database/Redis passwords in `.env`. Do not commit `.env`.

4. Start infrastructure:

   ```powershell
   docker compose up -d postgres redis
   ```

5. Install and prepare the applications:

   ```powershell
   npm install
   npm --prefix apps/backend run prisma:generate
   npm --prefix apps/backend run prisma:migrate:deploy
   npm --prefix apps/backend run start:dev
   ```

6. Start the frontend in a second terminal:

   ```powershell
   npm --prefix apps/frontend run dev
   ```

The frontend is available at `http://localhost:3000`. The API prefix is `/api/v1`; Swagger is available at `/api/docs` when enabled by the backend configuration.

## Local credentials and delivery notes

For required local values and optional provider keys, see [Local Demo Delivery Readiness](docs/DELIVERY_READINESS.md). Keep all secrets in `.env` or a secret manager; never send them in chat or commit them. The technical project write-up is [PROJECT_REPORT.md](docs/PROJECT_REPORT.md).

## Submission documents

- [Architecture diagram and overview](docs/ARCHITECTURE.md)
- [ER diagram](docs/ER_DIAGRAM.md)
- [Technical project report](docs/PROJECT_REPORT.md)
- [Delivery and evidence readiness](docs/DELIVERY_READINESS.md)
- [Vercel frontend + Neon database deployment](docs/VERCEL_NEON_DEPLOYMENT.md)
- Swagger API documentation: run the backend and open `/api/docs`.

## Docker development stack

```powershell
docker compose --file compose.yaml --file compose.dev.yaml up --build
```

The development Nginx entry currently binds loopback HTTP only. It is not a production HTTPS deployment.

Production proxy configuration and TLS instructions are in `infrastructure/README.md` and `infrastructure/DEPLOYMENT.md`.

## Production images and deployment

GitHub Actions validates pull requests and pushes to `main`. Successful pushes to `main` and `v*` release tags publish backend and frontend images to GHCR. The production Compose stack uses those images, keeps PostgreSQL and Redis off host ports, and exposes the HTTPS Nginx edge. See [production deployment instructions](infrastructure/DEPLOYMENT.md) and start from `.env.production.example`; do not commit real deployment secrets.

Image publication is automated; deployment still requires a configured host, DNS, TLS certificate, GHCR pull access, private environment values, and tested database backups. No live deployment is claimed by this repository.

## Platform bootstrap

Set the `BOOTSTRAP_*` variables in `.env`, then run the platform bootstrap profile in an isolated database. Bootstrap creates or verifies the immutable internal platform tenant and an initial Super Admin account.

Never use the platform bootstrap workflow against a shared database until the approved migration and key-custody gates have been satisfied.

## Architecture & Module Overview

MedCore HMS is engineered as a high-security, multi-tenant healthcare information management platform with strict tenant isolation, role-based authorization, and comprehensive clinical audit logging.

```
                          ┌────────────────────────┐
                          │    Next.js 15 Client   │
                          │ (All 9 Role Dashboards)│
                          └───────────┬────────────┘
                                      │ REST / WebSocket
                                      ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        NestJS Backend (Port 3001)                      │
│                                                                        │
│ ┌────────────────┐ ┌────────────────┐ ┌──────────────────────────────┐ │
│ │ Authentication │ │  Appointments  │ │ Medical Records / Encounters │ │
│ └────────────────┘ └────────────────┘ └──────────────────────────────┘ │
│ ┌────────────────┐ ┌────────────────┐ ┌──────────────────────────────┐ │
│ │  Prescriptions │ │   Laboratory   │ │     Pharmacy & Inventory     │ │
│ └────────────────┘ └────────────────┘ └──────────────────────────────┘ │
│ ┌────────────────┐ ┌────────────────┐ ┌──────────────────────────────┐ │
│ │ Billing/Razorpay│ │ Notifications  │ │    Search & Role Analytics   │ │
│ └────────────────┘ └────────────────┘ └──────────────────────────────┘ │
│                                                                        │
│ ┌────────────────────────────────────────────────────────────────────┐ │
│ │ Multi-Tenant Context Interceptor & Tenant Isolation Guard          │ │
│ └────────────────────────────────────────────────────────────────────┘ │
└───────────────────────┬──────────────────────┬─────────────────────────┘
                        │                      │
                        ▼                      ▼
             ┌─────────────────────┐┌─────────────────────┐
             │ PostgreSQL 16 DB    ││ Redis 7 / BullMQ    │
             │ (Row-Level Security)││ (Tokens, Lockouts)  │
             └─────────────────────┘└─────────────────────┘
```

### Eight Core Modules & Supporting Infrastructure

1. **Authentication & Identity (`FR-001`, `SEC-001–008`):**
   - Tenant-scoped sign-in and registration with hospital slug routing.
   - Access token JWTs (15 min TTL) + HTTP-only rotation refresh cookies (7 days TTL).
   - Redis-backed session rotation and token reuse detection.
   - Account lockout after 5 consecutive failed attempts (15-minute lock).
   - Password policy enforcing 12–72 character length with uppercase, lowercase, numbers, and special symbols.
   - Cryptographic single-use password reset tokens (30 min TTL).
   - Google OAuth 2.0 strictly scoped to the `PATIENT` role (`SEC-008`).

2. **Appointments & Scheduling (`FR-002`, `WF-007–009`):**
   - Availability calendar, slot generation, and exception overrides.
   - Pessimistic locking for conflict-safe appointment booking.
   - Rescheduling lifecycle (`PENDING`, `CONFIRMED`, `COMPLETED`, `CANCELLED`).

3. **Electronic Medical Records (`FR-003`, `WF-010–012`):**
   - Encounter-linked medical records created upon consultation start.
   - Immutable clinical entries (Vitals, Chief Complaints, Diagnoses, Treatment Plans).
   - Auditable clinical corrections/amendments preserving previous values and capture reasons.
   - Private clinical attachment upload (up to 20 MB) with secure streaming and authorization checks.

4. **Prescriptions & Medication (`FR-004`, `WF-013`):**
   - Interactive prescription creation modal with medication autocomplete and dosage guidance.
   - Digital prescription signing and printable/downloadable PDF generation.

5. **Laboratory Information Management (`FR-005`, `WF-014–017`, `LT-01`):**
   - Test catalogue management with reference intervals and standard pricing.
   - Sample intake desk for Receptionists with barcode tracking and specimen types.
   - Structured result entry, two-technician review/approval guard, and diagnostic PDF report upload/download.

6. **Pharmacy & Inventory (`FR-006`, `WF-018–020`):**
   - Physical lot and batch reception with manufacturing/expiry dates.
   - Strict FIFO inventory movement and automatic batch selection.
   - Low-stock alerts, quarantine of expired lots, and complete signed prescription dispensing.

7. **Billing & Payments (`FR-007`, `WF-021–025`, `AC-01–04`):**
   - Itemized invoice drafting, finalization, and line item tracking.
   - Cash collection counters for Accountants with receipt numbers.
   - Razorpay payment order initiation, client-side checkout, and HMAC-SHA256 server verification.
   - Webhook processing with idempotency receipts and invoice status synchronization.

8. **Notifications & Communications (`FR-008`):**
   - Multi-channel notification pipeline (In-App, Email via SMTP/Mailpit in local Docker development, SMS via Twilio).
   - Outbox pattern and BullMQ async worker processing.
   - Patient preference controls and unread count badge synchronization.

---

## Isolated synthetic browser-test fixtures

The repository provides deterministic synthetic test fixtures and accounts for all roles across two isolated test hospitals (`general-hospital` and `metro-health`).

To seed the local isolated test environment with fresh synthetic credentials:

```powershell
npm run test:browser:seed
npm run test:browser
```

The seeder creates the accounts and saves the generated local password to `.env.browser-test.local` under `BROWSER_TEST_PASSWORD`.

### Local fixture account matrix (all 9 roles)

The seeder generates a random password and stores it only in the ignored `.env.browser-test.local` file. There is no shared default password. These fixture accounts are disposable test identities, not public demo credentials, and must never be used with real patient data.

| # | Role | Hospital Slug | Login Email | Workspace Landing | Primary Responsibility |
|---|---|---|---|---|---|
| 1 | `SUPER_ADMIN` | Read `hospitalSlug` from the generated manifest | `super-admin@browser-test.example` | `/super-admin/dashboard` | Platform tenant management and hospital onboarding |
| 2 | `HOSPITAL_ADMIN` | `medcore-browser-test-a` | `hospital-admin-a@browser-test.example` | `/hospital-admin/dashboard` | Department, doctor, staff, room/bed, and nurse assignment administration |
| 3 | `DOCTOR` | `medcore-browser-test-a` | `doctor-a@browser-test.example` | `/doctor/dashboard` | Clinical encounters, availability, records, prescriptions, and lab orders |
| 4 | `NURSE` | `medcore-browser-test-a` | `nurse-a@browser-test.example` | `/nurse/dashboard` | Assigned-patient vitals and medication administration |
| 5 | `RECEPTIONIST` | `medcore-browser-test-a` | `receptionist-a@browser-test.example` | `/receptionist/dashboard` | Patient registration, exact lookup, appointment booking/rescheduling, sample intake |
| 6 | `LAB_TECHNICIAN` | `medcore-browser-test-a` | `lab-technician-a@browser-test.example` | `/lab-technician/dashboard` | Diagnostic worklist, results, reports, and approval queue |
| 7 | `PHARMACIST` | `medcore-browser-test-a` | `pharmacist-a@browser-test.example` | `/pharmacist/dashboard` | Stock batches, FIFO dispensing, and expiry alerts |
| 8 | `ACCOUNTANT` | `medcore-browser-test-a` | `accountant-a@browser-test.example` | `/accountant/dashboard` | Invoices, cash collection, and payment history |
| 9 | `PATIENT` | `medcore-browser-test-a` | `patient-a@browser-test.example` | `/portal/dashboard` | Own appointments, records, reports, prescriptions, and billing |
| B | `HOSPITAL_ADMIN_B` | `medcore-browser-test-b` | `hospital-admin-b@browser-test.example` | `/hospital-admin/dashboard` | Isolated Hospital B account for tenant-boundary verification |
| B | `PATIENT_B` | `medcore-browser-test-b` | `patient-b@browser-test.example` | `/portal/dashboard` | Isolated Hospital B patient for cross-tenant checks |

*The fixture seeder targets the isolated browser-test database. Do not point it at a shared or production database.*

## Verification commands

```powershell
npm run typecheck
npm run frontend:typecheck
npm run build
npm run frontend:build
npm test
npm --prefix apps/backend test -- --coverage
npm run frontend:test
npm run prisma:validate
```

The backend has isolated PostgreSQL/Redis workflow suites:

```powershell
npm run test:e2e
npm run test:e2e:appointments
npm run test:e2e:laboratory
npm run test:e2e:pharmacy
npm run test:e2e:phase2
```

Do not interpret unit or isolated E2E suites as proof of live provider delivery, browser acceptance or cloud deployment.

## External integrations

Optional adapters require configuration before use:

- Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- Email: local Docker captures SMTP messages in Mailpit at `http://localhost:8025`; no sender-domain verification is needed locally. Configure a real SMTP relay for external delivery.
- Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`
- S3-compatible storage: `S3_BUCKET`, `S3_REGION`, optional endpoint and access credentials
- Clinical encryption: `CLINICAL_ENCRYPTION_KEY`, `CLINICAL_ENCRYPTION_KEY_VERSION`

Stripe and TPA/insurance remain deferred or unresolved as described in the [technical project report](docs/PROJECT_REPORT.md); they must not be represented as live implementation.

## Security and release gates

Before real clinical data or public deployment:

- supply distinct access/refresh secrets and rotate them through the approved secret manager
- configure HTTPS and TLS certificates
- provision, custody, rotate and recover clinical encryption keys
- obtain applicable jurisdiction/compliance review
- configure an approved isolated staging database and two-hospital fixtures
- verify Razorpay, an SMTP relay, Twilio and S3 with real staging provider accounts
- complete authenticated nine-role browser workflows
- preserve test and coverage artifacts

## Health endpoints

- `GET /api/v1/health/live`
- `GET /api/v1/health/ready`
