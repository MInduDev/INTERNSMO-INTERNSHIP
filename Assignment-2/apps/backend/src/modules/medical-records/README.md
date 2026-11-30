# Electronic Medical Records

Phase 3.2 implements encounter-linked medical records using the existing `MedicalRecord`, `MedicalRecordEntry`, `MedicalRecordAmendment`, and `MedicalRecordAttachment` schema. No duplicate clinical entities were introduced. PostgreSQL remains the source of truth for tenant ownership, encounter links, entry history, and attachment metadata.

## Encounter creation

An assigned active Doctor starts an encounter with `POST /api/v1/medical-records` and an appointment ID. Only a same-hospital, confirmed appointment can transition to `IN_PROGRESS`. The appointment transition and unique MedicalRecord insert run in one transaction under the appointment row lock. `PATCH /api/v1/appointments/:id/status` uses the same creation step when the Doctor selects `IN_PROGRESS`; receptionists cannot start encounters. The existing unique `(hospitalId, appointmentId)` constraint prevents duplicates.

## Clinical data and history

Each clinical submission creates an immutable MedicalRecordEntry. Vitals are validated in explicit units and stored in the existing measurement columns; PostgreSQL derives BMI from height and weight. Sending a client BMI is rejected. Other clinical content is stored as type-validated JSON encrypted in `payloadCiphertext`. Allergy entries and adverse drug reactions are separate additions; vaccination history is one entry per dose; family-history flags are recorded as append-only snapshots. Diagnosis entries accept optional ICD-10 codes.

Corrections use immutable MedicalRecordAmendment rows containing encrypted previous and corrected values plus the correction reason. Responses retain the original value and ordered amendment history and also expose the effective value. MedicalRecord, MedicalRecordEntry, amendments, and attachment metadata cannot be updated or deleted through the database triggers. There is no medical-record deletion API.

## Encryption

Clinical payloads are encrypted/decrypted only through the approved PostgreSQL `medcore_encrypt_clinical` and `medcore_decrypt_clinical` pgcrypto functions. `CLINICAL_ENCRYPTION_KEY` and `CLINICAL_ENCRYPTION_KEY_VERSION` must be provisioned outside source control. The API fails closed with `503 CLINICAL_ENCRYPTION_NOT_CONFIGURED` when the key is absent or too short. The key must be at least 32 bytes. Diagnosis, notes, allergy/ADR details, vaccination, family history, and amendments are all encrypted. Vitals are stored in the existing typed columns; BMI is database-generated. Key rotation and backup/recovery are operational owner gates in `DECISION_LOG.md`.

## Attachments

Uploads accept only PDF, JPEG, PNG, and TIFF data whose detected file signature, extension, and supplied MIME type agree. Files over 20 MiB and unrecognized/executable types are rejected. The service hashes the content, generates a tenant-scoped opaque object key, stores objects privately with S3 server-side encryption, and records the owner, original filename, MIME, size, and SHA-256 digest in PostgreSQL. Download requests are streamed from the private bucket only after the same record/patient/doctor/tenant checks as EMR reads; public URLs and signed URLs are not returned.

Configure `S3_BUCKET`, `S3_REGION`, and optionally `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. Credentials may instead come from the deployment's AWS identity provider. The adapter implements S3-compatible put/get/delete-for-compensation operations. No external bucket was available for verification in this environment; the API reports a clear service-unavailable error when the bucket is not configured.

## API

All responses use the shared API envelope. Swagger is served at `/api/docs`.

| Method and path | Access |
|---|---|
| `POST /api/v1/medical-records` | Doctor; starts a confirmed assigned appointment and creates its record |
| `GET /api/v1/medical-records/:patientId?page=&pageSize=` | Doctor with a same-patient appointment, Nurse in the same hospital, or the Patient for their own ID |
| `POST /api/v1/medical-records/:recordId/entries` | Assigned Doctor; append a validated clinical entry or vitals during an active encounter |
| `POST /api/v1/medical-records/:recordId/entries/:entryId/amendments` | Original author or assigned Doctor; append a reasoned correction |
| `POST /api/v1/medical-records/:recordId/attachments` | Assigned Doctor during an active encounter; private file upload, max 20 MiB |
| `GET /api/v1/medical-records/:recordId/attachments/:attachmentId` | Doctor within patient scope, same-hospital Nurse, or owning Patient |

Super Admin, Hospital Admin, Receptionist, and unrelated roles receive no clinical-record access. Super Admin platform scope does not grant access to patient records.

## Validation and tests

Unit tests cover payload/vitals and file signature validation, role guards, BMI input rejection, encryption/decryption behavior, append-only paths, and authorization. PostgreSQL/Redis E2E tests cover encounter creation, duplicate prevention, tenant/patient isolation, attachment access, and database guards when the test services are available. E2E tests use invented fixture data only.
