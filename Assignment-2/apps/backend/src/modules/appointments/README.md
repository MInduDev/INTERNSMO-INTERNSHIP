# Appointment Management

Phase 3.1 backend module for doctor availability, appointment booking and lifecycle, tenant-scoped reads, audit history, and scheduled reminders. It uses the shared NestJS authentication, Prisma, tenant-context, and audit infrastructure.

## Architecture and data

- `appointments.controller.ts` exposes versioned REST routes with role guards.
- `appointments.dto.ts` validates request data and describes request schemas in Swagger.
- `appointments.service.ts` enforces tenant, patient, doctor-assignment, scheduling, lifecycle, concurrency, and transactional reminder creation.
- `appointments.scheduling.ts` contains pure schedule, DST, overlap, and reminder-deadline helpers.
- `appointment-reminder-outbox.dispatcher.ts` scans the tenant-scoped database outbox and reconstructs missing BullMQ jobs.
- `appointment-reminder.processor.ts` claims outbox rows, revalidates appointment and channel state, and handles email/SMS delivery from separate BullMQ queues.
- The Prisma models include `DoctorAvailability`, `DoctorAvailabilityException`, `Appointment`, `AppointmentReschedule`, `Notification`, `NotificationDelivery`, and the appointment reminder outbox. The forward-only outbox migration is `20261120143000_appointment_reminder_outbox`.
- Schedule wall times and exception dates use the hospital IANA timezone. Appointment start/end values are timezone-qualified instants, with timezone and UTC offsets stored as snapshots. Nonexistent DST wall times are omitted; repeated wall times resolve to the earlier instant.

## API

All paths are prefixed with `/api/v1`; success and error responses use the shared API envelope. Swagger is served at `/api/docs`.

| Method and path | Access |
|---|---|
| `GET /appointments/availability?doctorId=&departmentId=&from=&to=&hospitalId=` | Patient or Receptionist; booking discovery only |
| `POST /appointments` | Patient or Receptionist; Patients are bound to their own profile, Receptionists must specify a same-hospital patient |
| `GET /appointments?hospitalId=&doctorId=&patientId=&departmentId=&status=&from=&to=&page=&pageSize=` | Patient (own records), assigned Doctor, or same-hospital Receptionist |
| `GET /appointments/:id` | Patient owner, assigned Doctor, or same-hospital Receptionist |
| `GET /appointments/:id/history` | Same as appointment detail; returns audit and existing reschedule history |
| `PATCH /appointments/:id/status?hospitalId=` | Assigned Doctor or same-hospital Receptionist, subject to the transition table |
| `GET /doctor/availability/mine` | Doctor; own schedule and exceptions |
| `POST /doctor/availability` | Doctor; creates own weekly schedule |
| `PATCH /doctor/availability/:availabilityId` | Doctor; updates own schedule |
| `PATCH /doctor/availability/:availabilityId/deactivate` | Doctor; deactivates own schedule |
| `POST /doctor/availability/:availabilityId/exceptions` | Doctor; adds a date closure or override to own schedule |

The PRD explicitly assigns appointment creation to Patient/Receptionist and status updates to Doctor/Receptionist. Its endpoint summary does not explicitly map every read or availability route; those routes are restricted to the appointment-operational roles above, with object/tenant scope. Hospital Admin, Super Admin, Nurse, Lab Technician, Pharmacist, and Accountant are denied appointment access. Client-supplied hospital IDs cannot grant cross-tenant access.

## Role and lifecycle permissions

| PRD role | Appointment access |
|---|---|
| Super Admin | None; platform-wide scope does not grant clinical-record access |
| Hospital Admin | None; appointment access is not granted by the PRD |
| Doctor | Own availability; read assigned appointments; `CONFIRMED -> IN_PROGRESS -> COMPLETED` |
| Nurse | None |
| Receptionist | Discover slots, book for a same-hospital patient; confirm/cancel pending, cancel confirmed, or mark confirmed `NO_SHOW` |
| Lab Technician | None |
| Pharmacist | None |
| Accountant | None |
| Patient | Discover slots; book and read only their own appointments |

Booking creates `PENDING`. Terminal states cannot be reopened. `CANCELLED` and `NO_SHOW` release an interval; `PENDING`, `CONFIRMED`, `IN_PROGRESS`, and `COMPLETED` continue to reserve it. Emergency booking bypasses schedule availability only; it does not bypass doctor or patient overlap checks. When the assigned Doctor transitions a confirmed appointment to `IN_PROGRESS`, the same row-locked transaction creates its unique MedicalRecord; see the [EMR module](../medical-records/README.md). Important writes are recorded by the existing database audit triggers.

## Booking and concurrency

Slot discovery is advisory; the booking transaction is authoritative. Booking uses PostgreSQL's `medcore_lock_appointment_scope` helper inside the same Prisma transaction as validation and insert. It locks Doctor then Patient, verifies active doctor/department membership and schedule/exception availability, rechecks overlaps for both Doctor and Patient, and inserts `PENDING`. Date exceptions are applied during the recheck.

Two partial PostgreSQL GiST exclusion constraints reject overlapping occupied intervals for the same hospital/Doctor and hospital/Patient. They protect against concurrent inserts even if an application pre-check is missed. Status changes use the same consistent Doctor/Patient/Appointment lock order. Schedule overlap and exception validity are protected by existing database constraints/triggers.

## Reminders

The PRD requires email and SMS reminders 24 hours and 1 hour before an appointment. Receptionist confirmation creates the reminder notifications, channel delivery rows, and outbox rows in the same PostgreSQL transaction as the appointment status change. The database is authoritative; a periodic dispatcher submits due-soon work to BullMQ using the outbox UUID as the deterministic job ID and repairs missing Redis jobs after Redis/worker downtime. The worker claims each outbox row with a conditional database update and lease, then re-checks appointment status, recipient contact/phone verification, and current channel preference before dispatch. Cancelled or otherwise inactive appointments are not sent. BullMQ retries provider errors; pending and expired claims remain recoverable from PostgreSQL.

This design provides durable, at-least-once dispatch with concurrent duplicate-claim prevention. Exactly-once external delivery cannot be guaranteed if a provider accepts a message but the process fails before recording success; provider idempotency support would be needed to close that window. Resend and Twilio credentials are required for provider delivery and were not locally verified. Reminder delivery metadata is assigned the existing 90-day expiry; automated deletion/retention cleanup is outside this module.

## Deferred and validation

- Rescheduling is intentionally deferred. No actor, allowed state, or post-encounter rescheduling rule is approved; no reschedule write endpoint is exposed.
- DTOs validate UUIDs, ISO date/time values, schedule-time formats, enum values, pagination limits, and string bounds. Services additionally verify timezone-qualified instants, intervals, doctor membership, availability, tenant/patient ownership, and lifecycle transitions.
- Unit tests cover weekly weekday and exception behavior, DST gap/fold policy, reminder deadlines, role guards across all nine roles, outbox recovery after Redis failure/restart, worker retries, duplicate claims, and cancellation suppression.
- `test/appointments.e2e-spec.ts` covers PostgreSQL/Redis booking, different-patient concurrent booking for one Doctor slot, schedule exceptions, patient overlap across doctors, isolation, cross-hospital rejection, Hospital Admin denial, lifecycle/cancellation, durable reminder creation and job recovery, and audit history.
