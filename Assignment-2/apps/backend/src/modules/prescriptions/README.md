# Prescription Management

## Workflow

1. A Doctor starts a confirmed appointment encounter through the EMR module.
2. The Doctor searches the active medicine catalogue for the same hospital.
3. The Doctor creates an itemized prescription against the encounter's in-progress appointment and medical record.
4. MedCore signs the prescription in-memory with the encounter timestamp and stores a signed PDF in private object storage.
5. The Doctor or owning Patient retrieves, lists, audits, or downloads the prescription.

Prescriptions are signed and finalized at creation. They are not silently editable or deletable. Existing values are preserved; amendment and cancellation behavior is an owner decision.

## Endpoints

| Method | Path | Permission |
|---|---|---|
| `POST` | `/api/v1/prescriptions` | Assigned Doctor for an in-progress encounter |
| `GET` | `/api/v1/prescriptions` | Assigned Doctor or owning Patient |
| `GET` | `/api/v1/prescriptions/:id` | Assigned Doctor or owning Patient |
| `GET` | `/api/v1/prescriptions/:id/history` | Assigned Doctor or owning Patient |
| `GET` | `/api/v1/prescriptions/:id/pdf` | Assigned Doctor or owning Patient |
| `GET` | `/api/v1/medicines` | Doctor or Pharmacist |

All hospital-owned reads and writes use the authenticated hospital tenant. Super Admin, Hospital Admin, Nurse, Receptionist, Lab Technician, Accountant, and Pharmacist cannot create or view prescription records unless the Pharmicist searches the catalogue. A Pharmacist can never access prescription clinical records through this module.

## Clinical fields and validation

Every prescription item requires:

- an active same-hospital medicine catalogue ID;
- dosage as an explicit prescribed value;
- frequency: `OD`, `BD`, `TDS`, `QID`, or `SOS`;
- duration in positive whole days;
- optional special instructions;
- optional quantity and quantity unit, supplied together;
- optional route of administration;
- optional refill count, from `0` through `12`.

Dosage format examples are `500 mg`, `5 mL`, `1 unit`, and `1.5 g`. Validation does not convert or recommend dosages. Duration and refill values are not clinical recommendations.

## Relationships

`Prescription` links an appointment, medical record, patient, doctor, and hospital. `PrescriptionItem` links one medicine and carries the exact per-item dose, frequency, duration, quantity, route, refill, and instructions. Composite hospital-scoped foreign keys preserve tenant isolation.

## Lifecycle and history

The existing prescription status is `DRAFT` or `SIGNED`. This implementation creates only `SIGNED` prescriptions. The `signedAt` and `signedPdfStorageKey` are set together with audit and notification records in one transaction.

No update or delete endpoints exist. Prescription items and signed PDFs are immutable. The existing audit log preserves creation history.

## Owner decisions required

- Whether prescriptions may be amended after signing, and whether amendments require a second signer.
- Whether signed prescriptions may be cancelled or expired, and by which roles.
- Maximum allowed refill policy may require jurisdiction-specific approval.
- Digital signature identity and cryptographic signature format require a legal/compliance decision.
- PDF letterhead and signature asset management remain deployment configuration.
