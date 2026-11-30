# Laboratory Module

## Workflow

1. An assigned Doctor creates a lab order from an in-progress encounter for one or more active same-hospital tests.
2. A Receptionist or Lab Technician records sample collection and a hospital-unique sample identifier.
3. A Lab Technician changes an active test to `PROCESSING`.
4. A Lab Technician creates a structured draft or submitted result revision with `PATCH /api/v1/lab-orders/:id/result`. `testId` identifies the order line; `observations` contains typed analyte values, and `initialStatus` is `DRAFT` by default or `SUBMITTED`. A correction also requires `revisionReason`.
5. A different selected Lab Technician with `canApproveLabReports=true` approves or rejects it.
6. An approved latest revision becomes visible to the ordering Doctor and owning Patient. Optional PDF reports are available only after approval and only while that revision remains current.

The PRD specifies the shared success/error envelope and the `PATCH /lab-orders/:id/result` route, but does not define this route's field-level request or response schema. The above DTO is the implemented contract; owner confirmation is still required for the exact field-level API contract.

## Revision integrity

`LabResult` revisions are a monotonic, non-branching chain for each `LabOrderTest`. Revision 1 is the first result after processing. Later revisions must supersede the latest terminal `APPROVED` or `REJECTED` revision, include an encrypted revision reason, and increment the revision number. Draft/submitted revisions cannot be replaced by another revision. The database has unique revision and successor constraints plus trigger checks; PostgreSQL locks the order-test row during revision insertion. Result observations and report attachment metadata are immutable after insertion, and LabResult rows cannot be deleted, via the forward-only `20261120180000_lab_result_observation_immutability` and `20261120190000_lab_result_no_delete` migrations.

Patients and Doctors receive only the current leaf revision when it is approved; if a newer draft, submitted, rejected, or approved revision exists, older approved values are not returned as current. History may show older approved observations to the owning Patient or authorized Doctor with an `isCurrent` marker; only Lab Technicians receive the full operational revision history. History report metadata for Patients and Doctors is limited to attachments on the current approved revision. Report download independently checks that the requested revision is still the latest and approved.

## Access boundaries

| Workflow | Access |
|---|---|
| Catalogue and order creation | Doctor; Lab Technician can read the catalogue |
| Order list/detail/history | Ordering or encounter-assigned Doctor, owning Patient, or same-hospital Lab Technician; Receptionists can list same-hospital orders only in `ORDERED` / `SAMPLE_COLLECTED` intake states, without result data |
| Sample collection | Receptionist or Lab Technician; same-hospital order must still be in `ORDERED` state |
| Processing, result entry/submission, report upload | Same-hospital Lab Technician |
| Approval/rejection | Selected Lab Technician with approval capability, distinct from uploader |
| Report download | Ordering Doctor or owning Patient, only for the current approved revision |

Super Admin, Hospital Admin, Nurse, Pharmacist, and Accountant do not receive clinical Lab access. Super Admin has no clinical bypass. The PRD does not provide complete route grants for the ancillary endpoints in this table; least-privilege implementation choices are recorded as owner decisions below.

## API

- `POST /api/v1/lab-orders`
- `GET /api/v1/lab-orders`
- `GET /api/v1/lab-orders/:id`
- `PATCH /api/v1/lab-orders/:id/collect`
- `PATCH /api/v1/lab-orders/:id/tests/:testId/process`
- `PATCH /api/v1/lab-orders/:id/result`
- `POST /api/v1/lab-orders/:id/tests/:testId/results`
- `POST /api/v1/lab-orders/:id/tests/:testId/results/latest/submit`
- `PATCH /api/v1/lab-orders/:id/tests/:testId/results/latest/review`
- `GET /api/v1/lab-orders/:id/history`
- `PATCH /api/v1/lab-orders/:id/cancel`
- `GET /api/v1/lab-tests`
- `POST /api/v1/lab-results/:resultId/attachments`
- `GET /api/v1/lab-results/:resultId/report`

The exact PRD route reuses the same `enterResult` service as the existing `POST .../tests/:testId/results` route; result-writing and revision logic are not duplicated.

## Notifications and report storage

Approval atomically persists an in-app `Notification` for the owning Patient and ordering Doctor plus preference-aware EMAIL/SMS `NotificationDelivery` rows. The PRD event table specifies Email + In-app push for `LAB_RESULT_APPROVED`; SMS delivery is also enabled per the remediation request. Email and SMS deliveries are dispatched through independent BullMQ queues and recovered from PostgreSQL `NotificationDelivery` rows, with the existing five-attempt exponential retry configuration. Delivery rows use the approved 90-day metadata expiry. Messages contain no result values. Provider sends were intentionally disabled in E2E; Resend and Twilio delivery with real credentials is NOT VERIFIED.

PDF is an optional uploaded attachment, not a generated report: the PRD allows structured results or a PDF, and UD-05 approves structured observations with an optional PDF. Upload checks PDF signature, extension, MIME type and the 20 MiB limit. Objects are private and accessed through the storage adapter after patient/Doctor authorization; no public object URL is exposed. The in-memory storage adapter was tested; external S3 delivery is NOT VERIFIED.

## Catalogue and clinical limits

The PRD does not define catalogue category/parameter administration endpoints or permissions. The implemented catalogue read uses the existing hospital-owned `LabTest` rows (`code`, `name`, `testType`); result observations are structured per order. Reference ranges with effective periods, age/sex applicability, units, and LOW/HIGH flags are supported when configured. No clinical reference values, critical-value thresholds, escalation policies, or generated PDF layout are invented.

## Verification

- Laboratory unit/PDF/storage validation tests: `npm --prefix apps/backend run test -- --runTestsByPath test/laboratory.service.spec.ts test/laboratory-file.validation.spec.ts test/laboratory-storage.adapter.spec.ts`
- PostgreSQL/Redis integration suite: `npm --prefix apps/backend run test:e2e -- --runTestsByPath test/laboratory.e2e-spec.ts`
- The E2E suite covers order/encounter validation, multi-test orders, collection and specimen uniqueness, processing, structured result revisions, approval/rejection/correction, patient/Doctor visibility, reports, audit, notifications/queue retries, non-branching concurrent revisions, competing review/status operations, cross-hospital denial, and all nine roles.
- The applied forward-only migration adds database immutability guards for result observations and report attachment metadata. It does not edit an applied migration or alter the Prisma model shape.

## Owner decisions required

- Confirm the field-level request/response contract for `PATCH /lab-orders/:id/result`; Section 08 supplies the endpoint, role, and shared envelope only.
- Confirm grants and object scope for ancillary catalogue, list/detail/history, collection, processing, review, upload, download, and cancellation routes; the PRD endpoint table only explicitly grants order creation to Doctor and result patching to Lab Technician.
- Confirm whether catalogue categories and parameter administration are required. The PRD does not specify their fields, roles, or management endpoints, so they are not implemented.
