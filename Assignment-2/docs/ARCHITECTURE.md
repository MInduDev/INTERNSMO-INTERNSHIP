# MedCore HMS — System Architecture

## Architectural baseline

The authoritative PRD specifies a layered system: browser/PWA → Next.js 15 frontend → HTTPS REST and WebSocket through Nginx → NestJS API → Prisma → PostgreSQL, with Redis, object storage, and a Socket.IO real-time server. *(p. 5)*

```text
Browser / PWA
  ├─ Next.js 15 App Router frontend (Vercel)
  └─ HTTPS REST + WebSocket
       └─ Nginx (TLS termination / reverse proxy)
            ├─ NestJS API (port 3001)
            │    ├─ official business modules (see MODULE_DEPENDENCIES.md)
            │    ├─ auth, tenant and role guards
            │    ├─ Prisma ── PostgreSQL 16 (AWS RDS)
            │    ├─ Redis 7 (sessions, cache, BullMQ)
            │    ├─ Socket.IO
            │    └─ S3-compatible file storage
            └─ Socket.IO connection / event delivery

BullMQ workers ── Redis queues ── SMTP (Mailpit locally) / Twilio / PDF and scheduled jobs
GitHub Actions ── tests/build/deploy ── AWS (API, DB, storage) + Vercel (web)
```

The diagram above is an implementation-oriented rendering of the PRD's text diagram, not a diagram embedded in the DOCX.

## Phase 2 backend foundation status

`apps/backend` contains the NestJS API, one lifecycle-managed Prisma Client, Redis and BullMQ infrastructure, authentication, role/permission guards, tenant context, shared HTTP handling, Swagger, structured logging, and health checks. Phase 2.1 adds the explicit Super Admin bootstrap and hospital onboarding routes plus same-hospital staff invitations. Phase 3.1 implements appointment scheduling, availability, booking, tenant-scoped reads, lifecycle transitions, audit history, and scheduled 24-hour/1-hour email/SMS reminders. Phase 3.2 implements encounter-linked EMR records, encrypted append-only clinical entries and amendments, access-controlled patient-history reads, and private S3-compatible attachments; see the [EMR module README](../apps/backend/src/modules/medical-records/README.md). Phase 3.3 implements encounter-linked prescription creation, hospital medicine search, signed PDF storage, prescription history/audit reads, and Doctor/Patient object-level authorization; see the [Prescription module README](../apps/backend/src/modules/prescriptions/README.md). Phase 3.4 implements encounter-linked laboratory orders, sample collection, processing, structured observations, immutable non-branching revisions, current-approved-only Patient/Doctor result visibility, selected-Lab-Technician approval, private optional PDF attachments, email/SMS BullMQ delivery, in-app notification persistence and audit history; see the [Laboratory module README](../apps/backend/src/modules/laboratory/README.md). Prescription amendment/cancellation, appointment rescheduling, Pharmacy, Billing, Google OAuth, frontend, Socket.IO, and other domain-specific workers remain outside or pending the approved implementation decisions. Local email is captured by Mailpit over SMTP; external email delivery requires a configured SMTP relay. Twilio/S3 external delivery requires provider credentials and was not verified locally.

## Monorepo layout

The PRD requires a monorepo scaffold and a shared `packages/types` package, and gives a frontend structure. The following is a proposed organization of those requirements; it does not introduce a new stack. *(pp. 3, 7, 17–18)*

```text
/
├─ apps/
│  ├─ frontend/                  # Next.js 15 App Router
│  │  ├─ app/(auth)/             # Login, register, forgot password, MFA
│  │  ├─ app/(dashboard)/        # Role-aware staff dashboards
│  │  ├─ app/(portal)/           # Patient self-service portal
│  │  ├─ components/ui/          # shadcn/ui primitives; do not modify
│  │  ├─ components/shared/
│  │  ├─ components/modules/
│  │  ├─ hooks/ services/ store/ types/ lib/ constants/
│  └─ backend/                  # NestJS API and workers
├─ packages/
│  └─ types/                    # Shared API DTO/request/response types
├─ docs/
│  ├─ PRD/
│  └─ reference/
└─ infrastructure/
   ├─ docker-compose.yml
   └─ nginx.conf
```

Place the Prisma schema and migrations under `apps/backend/prisma/` unless a later approved layout decision changes that location. All container build contexts are repository-relative and must use only these paths:

```yaml
services:
  frontend:
    build:
      context: ./apps/frontend
  backend:
    build:
      context: ./apps/backend
```

Do not use `apps/web`, `apps/api`, root `frontend/`, or root `backend/` paths. Compose files in `infrastructure/` must run with repository root as the working directory so the contexts resolve as `./apps/frontend` and `./apps/backend`.

**Boundary:** Frontend services use TanStack Query for API/server state; Zustand is kept focused on client state such as auth, notifications, and UI preferences. Next.js server components suit data-heavy pages; interactive charts and widgets are client components. *(p. 17–18)*

## Backend architecture

- NestJS feature modules map to the **eight official modules only**. Shared infrastructure (auth, authorization, tenant context, database, storage, notifications transport, observability) is supporting code, not additional business modules. *(pp. 7, 12–15)*
- Keep controller/DTO validation, business services, and Prisma data access separated. Use guards/interceptors for authentication, role checks, tenant context, and response/error conventions.
- Publish REST endpoints using the PRD's success/error/pagination envelope and document them in Swagger at `/api/docs`. Shared TypeScript types live in `packages/types`. *(p. 16, p. 23)*
- Use PostgreSQL transactions for workflows that must commit together (e.g. appointment booking and stock consumption). Appointment booking locks the Doctor row followed by the Patient row, then checks schedule exceptions and both overlap dimensions before inserting. Database exclusion constraints are the final double-booking safeguard; see the [Appointment module README](../apps/backend/src/modules/appointments/README.md).
- Use NestJS providers and explicit interfaces between feature modules to avoid circular dependencies.

## Multi-tenant strategy

**PRD requirement:** Shared SaaS deployment with row-level tenant identification: hospital-specific tables carry `hospitalId`; middleware validates every request; Super Admin can operate across tenants; all other roles are scoped to one hospital at authentication. *(p. 5)*

**Owner-approved policy:** Hospital-owned records, including child/derived records, are scoped by `hospitalId`; every request and database operation enforces that scope. Resolve tenant context from the authenticated user or an explicitly authorized hospital context, never from an untrusted request body alone; scope joins/lookups; verify ownership for nested resources. Super Admin cross-hospital actions must be explicit and audited. No cross-tenant data leakage is acceptable.

**Implemented foundation:** The JWT strategy validates the active database user, then an async request context supplies both the actor's home hospital and the operation's target hospital to Prisma. Ordinary roles remain bound to their home tenant. A Super Admin may enter a target-hospital context only for an explicit platform operation; that context retains the original actor ID and home-hospital association. Related writes propagate actor, client IP and request ID to transaction-local audit settings.

**Audit architecture:** `AuditLog.hospitalId` continues to reference the affected hospital. `actorUserId` now has a separate FK to `User.id`, preserving the actor's home hospital through the User row. A database insert trigger requires the logged actor to match `app.actor_user_id`, requires an active actor, and permits a cross-hospital record only for a Super Admin. Existing audit records and append-only update/delete protection are preserved. The change is in a forward migration; earlier migration files were not edited.

**Platform tenant:** The owner selected one dedicated internal platform Hospital for Super Admin home association. Its immutable `isPlatformTenant` flag is unique and excludes it from customer hospital listings and patient registration. The platform bootstrap runs only as an explicit Compose profile command using environment-provided credentials; it is not a public API. This tenant has no patient or clinical workflow.

**Hospital onboarding and staff:** `POST /api/v1/hospitals` is Super Admin-only and atomically creates an active customer hospital, its initial Hospital Admin, and a target-hospital audit event. `GET /api/v1/hospitals` lists customer hospitals only. `POST /api/v1/hospitals/:hospitalId/staff` is same-hospital Hospital Admin-only and permits Doctor, Nurse, Receptionist, Lab Technician, Pharmacist, and Accountant roles. Patient, Hospital Admin, and Super Admin assignment use separate restricted flows. Invitations are random one-time tokens stored as digests in Redis and expire after 72 hours; acceptance sets the password and verifies the account.

This follows the PRD's `hospitalId` row strategy rather than database-per-tenant or schema-per-tenant. Isolation tests are mandatory. PostgreSQL row-level security remains an optional defense-in-depth implementation choice; if used, its transaction/session behavior must be tested with pooled connections, and it does not replace application authorization.

## Database architecture

- PostgreSQL 16 is the relational source of truth; Prisma owns schema/migrations and type-safe queries. Normalize to 3NF. *(pp. 7, 9)*
- Add the PRD's minimum indexes (`hospitalId`, `patientId`, `doctorId`, `appointmentDate`) and query-driven indexes. Use `EXPLAIN ANALYZE` rather than guessing. *(p. 10)*
- Treat a medical record as append-only. The owner approved auditable amendments for corrections; never silently overwrite/delete clinical entries. Soft deletion is suggested only for Patient, Doctor, Appointment. Amendment fields and signature policy still need schema design. *(p. 9, p. 13; owner-approved decision)*
- The full database entity relationships are shown in [ER_DIAGRAM.md](./ER_DIAGRAM.md); implementation and design trade-offs are summarized in [PROJECT_REPORT.md](./PROJECT_REPORT.md).

## Redis caching and session strategy

The PRD specifies Redis 7 for: (1) refresh-token sessions/device tracking, (2) short-lived doctor-availability and medicine-count caches, and (3) rate-limit counters. Availability is explicitly suggested at a 60-second TTL. *(p. 5)*

**Recommended controls:** cache only read-heavy derived data; key cache entries by hospital and all relevant filters; invalidate on schedule/stock changes; never let a cache result authorize a booking or dispensing operation. PostgreSQL remains authoritative for availability, inventory and billing. Use Redis-backed BullMQ queues as well as sessions, while keeping job payloads free of unnecessary clinical data.

## Authentication and authorization architecture

- Passport.js strategies: JWT and Google OAuth are in the approved stack. *(p. 7)*
- Access JWT TTL: 15 minutes. Refresh token TTL: 7 days, httpOnly cookie; rotate on each refresh and reject reuse. Store/revoke sessions in Redis using the PRD's `rt:{userId}:{deviceId}` key pattern. *(p. 12, p. 20)*
- Email verification uses a six-digit OTP; phone verification uses SMS OTP via Twilio. Passwords use bcrypt cost 12. Do not log credentials, tokens, or OTPs. *(p. 12)*
- NestJS `@Roles()` decorator and guard enforce exactly the nine PRD roles; no additional system role is introduced. Selected Lab Technician accounts may receive report-approval capability within that existing role. Object-level checks still enforce patient ownership and hospital scope. Role checks alone do not prevent cross-tenant or cross-patient access. *(p. 11, p. 20–21; owner-approved decision)*
- **Owner-approved registration policy:** patients may self-register; staff provisioning follows UD-10: Super Admin creates Hospital Admins, and Hospital Admin provisions hospital-scoped staff. The public Patient registration route excludes the internal platform tenant.
- **Implemented auth:** Passport JWT, 15-minute access tokens, seven-day rotating HTTP-only Redis-backed refresh sessions, bcrypt cost 12, email OTP and password reset through a queued SMTP worker, and Twilio phone OTP. Local Docker routes SMTP to Mailpit; production requires a real SMTP relay. Google OAuth is not implemented.
- Permission claims returned by `/auth/me` include only explicit endpoint permissions in the PRD/RBAC matrix. Proposed (`P`) grants remain default-deny pending owner confirmation. Laboratory controllers use the shared role guard; their ancillary endpoint grants remain documented as owner decisions.
- Social buttons for Microsoft and Apple appear in the reference image but are not specified by the approved authentication stack; do not implement them without approval.

## Bed occupancy supporting workflow

The owner approved a minimal functional Room, Bed and Patient assignment workflow. Persist assignments and calculate occupancy from active database records; do not hardcode the dashboard KPI or infer inpatient admission management beyond this minimum. Room/Bed/assignment fields, assignment authorization and room-charge rules remain schema/workflow details to specify. This workstream does not add an official business module.

## Payment provider for the four-week cut line

The owner approved Razorpay test mode and cash-at-counter payments as the MVP priority. Verify Razorpay callbacks server-side and idempotently; cash payments require an authorized counter/accounting record. Stripe remains part of the original PRD scope and stack references but is deferred from the initial four-week integration, not removed.

## Real-time notifications and background jobs

**Real time:** Socket.IO delivers authenticated in-app events; use user and hospital rooms with server-derived membership. Events originate in backend workflows and feed independent notification-channel handlers. A failed SMS must not block email or in-app delivery. *(pp. 5, 15)*

**Queues:** Use BullMQ (named in the PRD's stack and workflow hints) on Redis for independent email, SMS and notification work, PDF generation, scheduled appointment reminders (24 hours and 1 hour), and nightly medicine-expiry scans (within 30 days). *(pp. 7, 12, 14–15)*

The foundation registers an `emails` queue, appointment-specific reminder email/SMS queues, and laboratory approval email/SMS queues with retry/backoff/retention defaults. Appointment confirmation persists 24-hour and 1-hour reminder deliveries and database outbox rows atomically. A periodic dispatcher recovers missing BullMQ jobs from PostgreSQL; workers lease outbox rows and re-check appointment status and channel preferences before using SMTP or Twilio. Laboratory approval atomically persists the in-app Notification plus preference-aware email/SMS NotificationDelivery rows; its periodic dispatcher recovers BullMQ jobs from those durable rows, and workers re-check expiry, channel preference, and current-approved revision before delivery. This is at-least-once dispatch, not exactly-once provider delivery. External providers were not called during E2E; S3 was tested using an in-memory adapter only.

**Reliability recommendation:** persist the domain change before enqueueing; make handlers idempotent; retry transient failures with bounded backoff; surface terminal failures to Sentry/operations. The PRD does not prescribe an outbox or exact retry policy; avoid claiming exactly-once delivery.

## File storage

- AWS S3 is in the approved infrastructure and the PRD specifically says EMR attachments are stored in S3, max 20 MB per file. Cloudinary appears as an architecture alternative/resource, not a settled selection. *(pp. 5, 13, 25)*
- The EMR module uses a private S3-compatible adapter, tenant-scoped opaque keys, streamed authorization-checked downloads, MIME/signature/extension validation, a 20 MiB limit, and server-side encryption. It does not expose public or signed object URLs. Provider availability and malware scanning remain deployment concerns; unsupported and executable file formats are rejected.
- Multer handles upload intake and Sharp image optimization; do not assume Sharp supports every clinical document type.

## Deployment

Development/prod containers use Docker Compose; Nginx handles reverse proxy and TLS. CI/CD uses GitHub Actions. The deployment target is Vercel for frontend and AWS EC2 plus managed PostgreSQL (RDS in the primary stack) for backend/data, with S3 storage. *(pp. 8, 22)*

The PRD also lists ECR image push, staging integration tests, blue-green production deploys, and health-check gates. These are targets, but a full production-grade pipeline may exceed a four-week solo project; scope should be approved against the minimal demo deployment.
