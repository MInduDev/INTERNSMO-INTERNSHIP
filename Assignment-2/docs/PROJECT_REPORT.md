# MedCore HMS — Technical Project Report

**Project:** Multi-tenant Hospital Management System  
**Report revision:** 1.0 draft for local/demo handoff  
**Date:** 29 November 2026  
**Technology:** Next.js 15, React 19, TypeScript, NestJS, Prisma, PostgreSQL 16, Redis 7, Docker Compose

## 1. Executive summary

MedCore HMS is a web-based hospital management platform intended to bring clinical, administrative, pharmacy, laboratory, and patient-facing work into one tenant-aware application. It is designed for multiple hospitals in one deployment. Hospital staff operate inside their hospital boundary, while a platform Super Admin can onboard hospitals and manage platform-level information.

The repository contains a substantial end-to-end implementation across nine roles. The main workflows connect patient registration and appointment booking to a clinical encounter, medical record entries, prescriptions and lab orders, pharmacy dispensing, invoice creation, payment recording, and patient-facing access. The backend is organized as NestJS modules backed by PostgreSQL and Prisma. Redis supports refresh sessions, rate limits, and BullMQ jobs. The frontend uses a Next.js App Router with separate workspaces for each role.

This report describes the implementation present in the source repository. It does not claim production deployment, regulatory certification, or completed live-provider acceptance. The selected handoff target is a local synthetic-data demo using Razorpay test mode and cash collection. Stripe remains deferred under the approved project decision, and insurance/TPA remains undefined.

## 2. Problem and goals

The project brief describes fragmented hospital operations in which registration, scheduling, clinical notes, laboratory results, pharmacy stock, and billing are handled in separate tools or paper processes. The resulting delays make it difficult for a clinician to see current results, for a patient to follow care, and for administrators to reconcile operations.

MedCore's goal is to demonstrate a shared operational record with role-specific access. A receptionist can register a patient and schedule a visit; a doctor can run the encounter and record clinical information; laboratory staff can process and approve tests; a pharmacist can fulfil a prescription from controlled stock; and billing staff can issue and reconcile invoices. Patients receive a restricted portal for their own visits and records.

The scope explicitly excludes video consultation, DICOM image rendering, AI diagnosis, native mobile applications, and HL7/FHIR integrations. The approved initial payment scope prioritizes Razorpay test mode and cash counter collection. Those decisions preserve the broader PRD requirements as deferred work where applicable; they do not redefine a deferred feature as completed.

## 3. Architecture

The repository is a small monorepo with two deployable applications. `apps/frontend` contains the Next.js interface. `apps/backend` contains the NestJS API, Prisma schema and migrations, job processors, and bootstrap tooling. `infrastructure` contains Docker Compose and Nginx configurations. `docs` contains the source PRD, decision record, architecture notes, ERD, audits, and operational instructions.

The frontend sends versioned REST calls to the backend under `/api/v1`. The API returns a shared response envelope, validates request DTOs, authenticates users with JWTs and refresh cookies, and applies role and tenant checks before data access. Swagger is configured at `/api/docs`. Socket.IO is used for authenticated in-app notification delivery. WebSocket access checks token revocation/version and joins tenant-and-user-specific rooms.

PostgreSQL stores application state. Prisma models define hospital ownership, users, roles, appointments, clinical records, prescriptions, lab results, medicine batches, invoices, payments, notifications, and audit records. Migrations capture schema evolution. Tenant context is applied to database requests and write operations. Redis stores refresh-session state and backs rate limiting and queued work. Docker Compose provides a local PostgreSQL and Redis setup with loopback-bound ports for development.

## 4. Data and tenancy design

Each customer hospital is a tenant identified by `hospitalId` on hospital-owned records. The authenticated actor's hospital is authoritative for non-Super-Admin requests. Client-provided tenant identifiers are checked against that identity. Super Admin cross-tenant operations are explicit and recorded. A dedicated internal platform hospital provides a valid tenant association for Super Admin accounts; it is excluded from customer hospital listings and patient registration.

The schema includes hospital, department, user, doctor, patient, appointment, medical record, prescription, lab, pharmacy, invoice, payment, notification, room, bed, and audit entities. Doctor and department membership is represented explicitly. Availability uses recurring schedules and date exceptions. Appointment records preserve scheduling timezone and offset information. Concurrent scheduling paths use database transactions and locking/rechecks to prevent conflicting bookings.

Clinical entries are append-only. Corrections are stored as amendment events with an author and reason, preserving the original entry. Lab observations use immutable revisions and only the current approved result is exposed to patient/doctor report routes. Pharmacy batches track quantities and movements; FIFO dispensing consumes eligible batches while preventing expired or quarantined stock from being used. Room occupancy is derived from active bed assignments. Rooms may be associated with a department for department-level occupancy reporting; this association is optional so existing rooms remain valid.

## 5. Roles and primary workflows

The application preserves the nine PRD roles:

| Role | Main workspace responsibilities |
|---|---|
| Super Admin | Platform dashboard, hospital onboarding, customer-hospital administration |
| Hospital Admin | Staff invitations, departments, doctors, rooms/beds, nurse assignments, hospital reporting |
| Doctor | Availability, appointments, encounters, clinical entries, prescriptions, lab orders and follow-ups |
| Nurse | Assigned-patient work, encounter vitals, medication administration events and corrections |
| Receptionist | Patient registration and exact lookup, appointment booking/rescheduling, invoices, sample intake |
| Lab Technician | Worklists, sample processing, structured results, report upload and permitted approvals |
| Pharmacist | Medicine inventory, stock batches, expiry alerts and prescription dispensing |
| Accountant | Invoice and payment ledgers, cash collection and currency-separated reporting |
| Patient | Own appointments, profile, prescriptions, approved laboratory results, invoices and payments |

The server remains the authorization boundary. Frontend route guards and role navigation improve usability but do not grant API permission. Patient records are checked against authenticated patient identity and role-specific relationships. Nurse access depends on explicit nurse-patient assignment. Doctor access to clinical profiles depends on the relationship defined by the approved workflow.

## 6. Security and privacy controls

Authentication uses password hashing, short-lived access tokens, rotating refresh sessions, password reset and email verification flows. JWT access and refresh secrets are separate environment values. Login and public-facing operations are rate limited. CORS origins are configured explicitly. Cookies are configured for secure production behavior, and Nginx has a production TLS template with HTTPS redirection, security headers, and proxy routes for REST and Socket.IO.

Clinical diagnosis and note data uses application-configured encryption, with the key supplied outside source control. Clinical attachments are private object-storage records served through authorized routes. File validation limits accepted clinical files and rejects unsafe formats. Audit entries capture actor, action, target, request context, and time for important writes. The platform uses invented data for demonstration; no real patient data should be placed in the local demo.

These controls are implementation measures, not a claim of HIPAA certification or compliance with a particular country's health-data law. A real deployment requires jurisdiction-specific legal and security review, key custody and rotation procedures, encrypted backups, incident response, retention decisions, provider agreements, and live HTTPS verification.

## 7. API, frontend, and interaction design

The backend is divided into feature modules for auth, hospitals, appointments, medical records, prescriptions, laboratory, pharmacy, billing, payments, notifications, analytics, and search. Controllers expose versioned routes; DTOs validate inbound data and describe request contracts in Swagger. Responses use a consistent success/error envelope and pagination metadata.

The Next.js frontend has separate route groups for role workspaces and a patient portal. Shared components provide cards, data tables, status badges, dialogs, loading/error states, and pagination. Dashboard views present operational summaries; clinical forms use constrained fields and server validation. Interactive features include appointment slot selection, exact patient lookup for Receptionists, global role-filtered search, result review, FIFO dispensing, and payment initiation.

The implementation uses TypeScript throughout. The frontend package includes React Hook Form, Zod, TanStack Query, Zustand, Recharts, and Socket.IO client dependencies. Existing pages predominantly use direct API helpers and local state; the project can continue consolidating repeated forms and server state handling in a later maintenance pass.

## 8. Background work and external providers

BullMQ/Redis processors support email delivery, notifications, appointment reminders, and scheduled pharmacy expiry processing. Email delivery uses SMTP (Mailpit in local Docker development), SMS delivery to Twilio, online checkout to Razorpay, and clinical objects to an S3-compatible API. Mailpit captures local messages for inspection and does not deliver them to external inboxes; deployments need a real SMTP relay.

Razorpay webhooks verify signatures and correlate provider events with tenant-scoped payment attempts. Cash collection is recorded by an authorized staff role. External callbacks and background jobs must be accepted only after their signatures, idempotency rules, and expected business identifiers have been checked. Provider sandbox behavior has not been represented as verified in this report.

## 9. Testing and quality gates

The repository contains Jest unit and integration suites, Vitest component tests, and Playwright browser workflow specs. Coverage and test files are present for scheduling, authorization, tenant access, clinical records, lab, pharmacy, billing, payments, notifications, and role interfaces. The browser fixture manifest describes two hospital tenants and synthetic role accounts.

In the 29 November 2026 delivery pass, backend and frontend TypeScript typechecks passed; backend ESLint passed; frontend ESLint completed with warnings; Prisma schema validation and client generation passed; backend and frontend production builds passed; and Docker Compose configuration parsed. The frontend build reports the multiple-lockfile workspace-root warning and lint warnings. Backend unit tests passed (25 suites, 83 tests) and frontend component tests passed (8 files, 21 tests). Backend Jest coverage measured 36.76% statements, 22.64% branches, 31.94% functions, and 40.09% lines. The generated HTML report was removed during test-environment cleanup and must be regenerated; these results are below the PRD coverage targets. Database-backed E2E and browser workflows were not run because the Docker daemon was unavailable. Migrations were not applied to a demo database, and provider integrations remain unverified. No final browser acceptance, tenant-isolation runtime verdict, or external-provider acceptance is asserted.

The remaining release verification must raise coverage to the stated targets, run critical browser journeys for all roles, and perform database-backed cross-tenant and cross-patient checks in an isolated local environment. Seeded fixtures must be generated only against the disposable test database.

## 10. Deployment and operational status

The repository includes local Compose services for PostgreSQL, Redis, backend, frontend, and Nginx. The development proxy binds to loopback HTTP. A separate production Nginx template handles TLS certificates supplied at runtime and redirects HTTP to HTTPS. The backend exposes health and readiness endpoints. CI configuration contains dependency installation and quality gates.

The selected handoff target is local/demo first. No AWS, Vercel, managed database, public DNS, or certificate account is required for this stage. A live deployment should be planned only after local acceptance, external provider verification, backup/restore rehearsal, and production secrets management. Deployment instructions are in `infrastructure/DEPLOYMENT.md`.

## 11. Project decisions and trade-offs

The project decision register narrows ambiguous requirements so the implementation can remain consistent. Important choices include one hospital per patient account in the MVP, recurring availability plus date exceptions, atomic appointment conflict handling, selected Lab Technician approvers distinct from result uploaders, immutable clinical corrections, full-prescription dispensing, and historical bed assignments with active-assignment uniqueness.

For payments, the initial owner-approved cut line is Razorpay test mode and cash. Stripe remains a deferred PRD requirement. Refunds, partial payments, and TPA/insurance claims lack an approved business model and are not presented as complete. Notification storage retains delivery metadata rather than full sensitive message bodies. The platform uses a single PostgreSQL deployment with tenant-scoped rows rather than database-per-hospital infrastructure, reducing operational overhead while requiring strict tenant controls and strong isolation verification.

## 12. Limitations and next steps

The current repository is suitable for completing a controlled local demo, not for loading production patient data. The most important remaining local delivery work is to configure secrets, start isolated Docker services, apply migrations to a disposable database, create the platform Super Admin, seed synthetic fixtures, and execute database/browser workflows. Provider behavior needs sandbox credentials and signed callback tests. Current coverage is below target, and a recorded walkthrough is still needed.

The PRD also calls for test coverage targets, demo data volume, a technical report, a recorded walkthrough, and a live demo. This report satisfies the written technical-report draft; the coverage artifact, verified demo data counts, and recording remain execution deliverables. The user selected local/demo packaging first, so no public URL or cloud deployment is claimed.

## 13. Conclusion

MedCore HMS has a broad, tenant-aware implementation spanning clinical and operational workflows for all nine roles. Source validation now passes for backend/frontend typechecking, Prisma schema validation, and production builds. Remaining work is largely about proving behavior in an isolated database/browser environment, providing required local/provider configuration, and assembling final evidence. The application should be described as a local demo candidate until those runtime gates are complete.
