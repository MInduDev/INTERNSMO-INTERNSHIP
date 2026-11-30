# MedCore HMS — Proposed Entity-Relationship Diagram

## Status

This ERD is the conceptual relationship reference for the implemented Prisma schema in `apps/backend/prisma/schema.prisma`. `[PROPOSAL]` relationships/constraints remain subject to owner review and deployment gates. `User.role` is a fixed nine-value enum, not a Role table.

## Tenant, setup, scheduling and encounters

```mermaid
erDiagram
    HOSPITAL ||--o{ USER : tenant
    HOSPITAL ||--o{ DEPARTMENT : configures
    HOSPITAL ||--o{ DOCTOR : employs
    HOSPITAL ||--o{ PATIENT : registers
    HOSPITAL ||--o{ ADDRESS : owns
    HOSPITAL ||--o{ ROOM : contains
    DEPARTMENT o|--o{ ROOM : locates
    HOSPITAL ||--o{ BED : contains
    HOSPITAL ||--o{ APPOINTMENT : scopes

    USER ||--o| DOCTOR : profile
    USER ||--o| PATIENT : profile
    DOCTOR ||--o{ DOCTOR_DEPARTMENT : assigned
    DEPARTMENT ||--o{ DOCTOR_DEPARTMENT : staffed_by
    DOCTOR_DEPARTMENT ||--o{ DOCTOR_AVAILABILITY : schedules
    DOCTOR_AVAILABILITY ||--o{ DOCTOR_AVAILABILITY_EXCEPTION : date_overrides
    USER ||--o{ DOCTOR_AVAILABILITY_EXCEPTION : created_by

    PATIENT ||--o{ APPOINTMENT : books
    DOCTOR ||--o{ APPOINTMENT : sees
    DEPARTMENT ||--o{ APPOINTMENT : schedules_in
    DOCTOR_DEPARTMENT ||--o{ APPOINTMENT : validates_membership
    USER ||--o{ APPOINTMENT : created_by
    APPOINTMENT ||--o{ APPOINTMENT_RESCHEDULE : history
    USER ||--o{ APPOINTMENT_RESCHEDULE : changes
    DOCTOR_DEPARTMENT ||--o{ APPOINTMENT_RESCHEDULE : old_membership
    DOCTOR_DEPARTMENT ||--o{ APPOINTMENT_RESCHEDULE : new_membership
    PATIENT o|--o{ ADDRESS : optionally_owns

    ROOM ||--o{ BED : contains
    BED ||--o{ BED_ASSIGNMENT : assigned_over_time
    PATIENT ||--o{ BED_ASSIGNMENT : occupies_over_time
    USER ||--o{ BED_ASSIGNMENT : assigned_by
    USER o|--o{ BED_ASSIGNMENT : released_by
```

`HOSPITAL ||--o{ ADDRESS` is required tenant ownership. The patient FK is optional because an Address may be hospital-owned or patient-owned; the `kind` CHECK requires `patientId` for PATIENT and null for HOSPITAL. A Hospital and a Patient may each have multiple addresses, with at most one marked primary by a partial unique index. Each DoctorAvailability has zero or more date exceptions; every exception references exactly one recurring availability row, not merely the DoctorDepartment. Availability being attached to DoctorDepartment remains a new proposal, not an earlier approved decision. AppointmentReschedule is a new proposed immutable event; its old/new membership FKs refer separately to the DoctorDepartment assignments.

## Clinical records, prescriptions, laboratory and pharmacy

```mermaid
erDiagram
    APPOINTMENT ||--o| MEDICAL_RECORD : encounter
    DOCTOR ||--o{ MEDICAL_RECORD : creates
    MEDICAL_RECORD ||--o{ MEDICAL_RECORD_ENTRY : records
    USER ||--o{ MEDICAL_RECORD_ENTRY : authors
    MEDICAL_RECORD_ENTRY ||--o{ MEDICAL_RECORD_AMENDMENT : amended_by
    USER ||--o{ MEDICAL_RECORD_AMENDMENT : authors
    MEDICAL_RECORD ||--o{ MEDICAL_RECORD_ATTACHMENT : has
    USER ||--o{ MEDICAL_RECORD_ATTACHMENT : uploads

    MEDICAL_RECORD ||--o{ PRESCRIPTION : produces
    DOCTOR ||--o{ PRESCRIPTION : signs
    APPOINTMENT ||--o{ PRESCRIPTION : appointment_scope
    PRESCRIPTION ||--o{ PRESCRIPTION_ITEM : contains
    MEDICINE ||--o{ PRESCRIPTION_ITEM : prescribed
    MEDICINE ||--o{ MEDICINE_BATCH : stocked_as
    MEDICINE_BATCH ||--o{ INVENTORY_MOVEMENT : changes_by
    USER o|--o{ INVENTORY_MOVEMENT : optional_human_actor
    PRESCRIPTION_ITEM o|--o{ INVENTORY_MOVEMENT : optional_dispensing_source

    MEDICAL_RECORD ||--o{ LAB_ORDER : requests
    APPOINTMENT ||--o{ LAB_ORDER : appointment_scope
    USER ||--o{ LAB_ORDER : ordered_by
    USER o|--o{ LAB_ORDER : sample_collected_by
    USER o|--o{ LAB_ORDER : processing_started_by
    LAB_ORDER ||--|{ LAB_ORDER_TEST : contains
    LAB_TEST ||--o{ LAB_ORDER_TEST : ordered_as
    LAB_TEST ||--o{ LAB_REFERENCE_RANGE : defines
    LAB_ORDER_TEST ||--o{ LAB_RESULT : revision
    LAB_RESULT o|--o| LAB_RESULT : predecessor_successor
    USER ||--o{ LAB_RESULT : uploaded_by
    USER o|--o{ LAB_RESULT : reviewed_by
    LAB_RESULT ||--o{ LAB_RESULT_OBSERVATION : reports
    LAB_REFERENCE_RANGE o|--o{ LAB_RESULT_OBSERVATION : snapshots
    LAB_RESULT ||--o{ LAB_REPORT_ATTACHMENT : attaches
    USER ||--o{ LAB_REPORT_ATTACHMENT : uploads
```

LabResult has an optional self-reference to its predecessor; the partial unique successor constraint makes the revision chain linear. Its `labTestId` is enforced by the composite FK to LabOrderTest, not by a separate LabTest FK. Results are visible to Patient/Doctor only when the newest revision is approved. A selected Lab Technician uploads; a different selected Lab Technician reviews/approves. A rejected or approved result can be superseded only by a new, reasoned revision under the LabOrderTest lock. For VITALS, broad input sanity bounds are proposal-only; BMI is generated from height and weight and rounded to two decimals, not caller-entered.

The forward-only `20261120180000_lab_result_observation_immutability` migration applies the shared immutable-row trigger to `LabResultObservation` and `LabReportAttachment`; `20261120190000_lab_result_no_delete` applies it to LabResult deletion. Together these preserve historical result values and report metadata at the database layer. Laboratory approval notifications link the owning Patient and ordering Doctor to the approved `LabResult`; EMAIL/SMS delivery metadata is stored in the existing unique-per-notification/channel `NotificationDelivery` relation, while the `Notification` row is the persisted in-app event.

InventoryMovement records are immutable; batch quantity changes are made in the same transaction. `RELEASE_FROM_QUARANTINE` is the equal-and-opposite ledger transfer from quarantined to available stock, requiring a reason and authorized Pharmacist action after a quality hold is cleared and before expiry. The daily expiry job locks and rechecks due batches, then records an atomic QUARANTINE movement and matching balance updates with deterministic key `AUTO_EXPIRE:<batchId>:<expiresOn>`.

This automatic expired-stock quarantine is a new schema proposal, separate from the PRD Hint for a nightly 30-day expiry report to Pharmacist/Hospital Admin; that Hint is not promoted to a required notification event here.

## Billing, notifications and audit

```mermaid
erDiagram
    APPOINTMENT ||--o| INVOICE : billed_once
    PATIENT ||--o{ INVOICE : receives
    USER o|--o{ INVOICE : finalizes
    INVOICE ||--o{ INVOICE_ITEM : itemizes
    LAB_ORDER_TEST o|--o{ INVOICE_ITEM : may_source
    PRESCRIPTION_ITEM o|--o{ INVOICE_ITEM : may_source
    INVOICE ||--o{ PAYMENT_ATTEMPT : has_attempts
    USER o|--o{ PAYMENT_ATTEMPT : records
    PAYMENT_ATTEMPT o|--o{ PAYMENT_WEBHOOK_RECEIPT : receives

    USER ||--o{ NOTIFICATION : receives
    APPOINTMENT o|--o{ NOTIFICATION : may_link
    LAB_RESULT o|--o{ NOTIFICATION : may_link
    PRESCRIPTION o|--o{ NOTIFICATION : may_link
    INVOICE o|--o{ NOTIFICATION : may_link
    PAYMENT_ATTEMPT o|--o{ NOTIFICATION : may_link
    MEDICINE_BATCH o|--o{ NOTIFICATION : may_link
    USER ||--o{ NOTIFICATION_PREFERENCE : configures
    NOTIFICATION ||--o{ NOTIFICATION_DELIVERY : dispatches

    USER o|--o{ AUDIT_LOG : acts
    HOSPITAL ||--o{ AUDIT_LOG : scopes
```

The diagram omits `AuditLog.targetType/targetId` as an edge: the PRD describes an “any entity” polymorphic target, which cannot be represented as a conventional SQL foreign key. InvoiceItem's copied `appointmentId` and `patientId` are checked by its composite FK to Invoice and by its optional source FKs to LabOrderTest or PrescriptionItem; InvoiceItem has no direct Appointment or Patient FK. Consultation and manually entered room charges are represented by the Invoice relationship; there is no BedAssignment source FK. PaymentAttempt's Invoice FK includes invoice amount and currency to enforce exact equality for both Razorpay and cash. LabReferenceRange overlap is protected by a PostgreSQL GiST exclusion constraint described in the proposal.

Notification source mapping, with exactly one non-null typed FK per event (same-tenant FKs apply):

| Events | Required FK |
|---|---|
| `APPOINTMENT_CONFIRMED`, `APPOINTMENT_REMINDER_24H`, `APPOINTMENT_REMINDER_1H`, `EMERGENCY_APPOINTMENT` | `appointmentId` |
| `LAB_RESULT_APPROVED` | `labResultId` |
| `PRESCRIPTION_READY` | `prescriptionId` |
| `INVOICE_GENERATED` | `invoiceId` |
| `PAYMENT_RECEIVED` | `paymentAttemptId` |
| `LOW_STOCK` | `medicineBatchId` |

## Cardinality and key notes

- All edges between tenant-owned entities are enforced with same-`hospitalId` composite foreign keys in the proposal.
- `Appointment` repeats `doctorId` and `departmentId` alongside its membership FK to DoctorDepartment to support PRD-required lookup indexes and guarantee department membership.
- `MedicalRecord` links to Patient and Doctor through its unique Appointment FK; it does not duplicate those identifiers. The record is created on the confirmed-to-in-progress encounter transition; its typed clinical entries, encrypted payloads, amendments, and attachment metadata are append-only.
- One Invoice per Appointment; many payment attempts per Invoice, but only one successful full settlement in MVP.
- One active BedAssignment per Bed and per Patient is enforced by partial unique indexes; assignment history remains.
- A `LabOrder` contains at least one `LabOrderTest`; this minimum is an application invariant, because a simple FK cannot enforce child existence.
- `LabOrder.sampleIdentifier` is optional before collection and uniquely identifies a collected specimen within a hospital.
- `LabResult` revisions form a non-branching chain: one successor per revision, unique sequential revisions per test, and only the latest revision is current.
- A DoctorAvailability has zero-to-many DoctorAvailabilityExceptions; each exception references exactly one availability row and is unique per schedule/local date.
- Hospital and Patient each have zero-to-many Addresses, with at most one primary per owner.
- `Notification` uses typed optional FKs instead of an unvalidated polymorphic link. `AuditLog` retains the PRD's generic polymorphic target.

## Diagram completeness

The ERD contains **38 models** and **83 explicit conceptual relationship edges** across the three compact relationship diagrams. The old and new AppointmentReschedule-to-DoctorDepartment composite FKs are shown as separate edges. The count is not a count of every inherited tenant FK.

`Hospital`, `User`, `Department`, `Doctor`, `DoctorDepartment`, `Patient`, `Address`, `Room`, `Bed`, `BedAssignment`, `DoctorAvailability`, `DoctorAvailabilityException`, `Appointment`, `AppointmentReschedule`, `MedicalRecord`, `MedicalRecordEntry`, `MedicalRecordAmendment`, `MedicalRecordAttachment`, `Prescription`, `PrescriptionItem`, `Medicine`, `MedicineBatch`, `InventoryMovement`, `LabTest`, `LabReferenceRange`, `LabOrder`, `LabOrderTest`, `LabResult`, `LabResultObservation`, `LabReportAttachment`, `Invoice`, `InvoiceItem`, `PaymentAttempt`, `PaymentWebhookReceipt`, `Notification`, `NotificationPreference`, `NotificationDelivery`, and `AuditLog`.

The following ER entity view supplies attributes and key annotations for every model. Field types and constraints are defined by the Prisma schema; composite keys and tenant foreign keys are included in the model definitions.

```mermaid
erDiagram
    HOSPITAL {
        uuid id PK
        string name
        string slug UK
        string timezone
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    USER {
        uuid id PK
        uuid hospitalId FK
        string email
        string emailNormalized
        string passwordHash
        string role
        string firstName
        string lastName
        string phone
        datetime emailVerifiedAt
        datetime phoneVerifiedAt
        boolean canApproveLabReports
        boolean isActive
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
    DEPARTMENT {
        uuid id PK
        uuid hospitalId FK
        string name
        string code
        string description
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    DOCTOR {
        uuid id PK
        uuid hospitalId FK
        uuid userId FK
        string specialization
        string licenseNumber
        string signatureStorageKey
        boolean isActive
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
    DOCTOR_DEPARTMENT {
        uuid hospitalId PK
        uuid doctorId PK
        uuid departmentId PK
        datetime createdAt
    }
    PATIENT {
        uuid id PK
        uuid hospitalId FK
        uuid userId FK
        date dateOfBirth
        string sexForReferenceRange
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
    ADDRESS {
        uuid id PK
        uuid hospitalId FK
        uuid patientId FK
        string kind
        string label
        boolean isPrimary
        string line1
        string line2
        string locality
        string city
        string region
        string postalCode
        string countryCode
        datetime createdAt
        datetime updatedAt
    }
    ROOM {
        uuid id PK
        uuid hospitalId FK
        string code
        string name
        string floorLabel
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    BED {
        uuid id PK
        uuid hospitalId FK
        uuid roomId FK
        string label
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    BED_ASSIGNMENT {
        uuid id PK
        uuid hospitalId FK
        uuid patientId FK
        uuid bedId FK
        uuid assignedByUserId FK
        uuid releasedByUserId FK
        datetime startedAt
        datetime endedAt
        string reason
        datetime createdAt
        datetime updatedAt
    }
    DOCTOR_AVAILABILITY {
        uuid id PK
        uuid hospitalId FK
        uuid doctorId FK
        uuid departmentId FK
        int weekday
        time startLocalTime
        time endLocalTime
        int slotMinutes
        date effectiveFrom
        date effectiveTo
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    DOCTOR_AVAILABILITY_EXCEPTION {
        uuid id PK
        uuid hospitalId FK
        uuid availabilityId FK
        date exceptionDate
        string kind
        time startLocalTime
        time endLocalTime
        string reason
        uuid createdByUserId FK
        datetime createdAt
    }
    APPOINTMENT {
        uuid id PK
        uuid hospitalId FK
        uuid doctorId FK
        uuid patientId FK
        uuid departmentId FK
        datetime startAt
        datetime endAt
        string scheduledTimezone
        int startOffsetMinutes
        int endOffsetMinutes
        string status
        boolean isEmergency
        uuid createdByUserId FK
        datetime statusChangedAt
        datetime cancelledAt
        string cancellationReason
        datetime deletedAt
        datetime createdAt
        datetime updatedAt
    }
    APPOINTMENT_RESCHEDULE {
        uuid id PK
        uuid hospitalId FK
        uuid appointmentId FK
        uuid changedByUserId FK
        uuid oldDoctorId FK
        uuid oldDepartmentId FK
        datetime oldStartAt
        datetime oldEndAt
        string oldScheduledTimezone
        int oldStartOffsetMinutes
        int oldEndOffsetMinutes
        uuid newDoctorId FK
        uuid newDepartmentId FK
        datetime newStartAt
        datetime newEndAt
        string newScheduledTimezone
        int newStartOffsetMinutes
        int newEndOffsetMinutes
        string reason
        datetime createdAt
    }
    MEDICAL_RECORD {
        uuid id PK
        uuid hospitalId FK
        uuid appointmentId FK
        uuid createdByDoctorId FK
        datetime createdAt
    }
    MEDICAL_RECORD_ENTRY {
        uuid id PK
        uuid hospitalId FK
        uuid medicalRecordId FK
        uuid authoredByUserId FK
        string entryType
        datetime capturedAt
        bytes payloadCiphertext
        int encryptionKeyVersion
        decimal systolicMmHg
        decimal diastolicMmHg
        int pulseBpm
        decimal temperatureC
        decimal spo2Percent
        decimal heightCm
        decimal weightKg
        decimal bmi
        datetime createdAt
    }
    MEDICAL_RECORD_AMENDMENT {
        uuid id PK
        uuid hospitalId FK
        uuid entryId FK
        uuid createdByUserId FK
        string targetFieldPath
        int sequence
        bytes previousValueCiphertext
        bytes correctedValueCiphertext
        bytes reasonCiphertext
        int encryptionKeyVersion
        datetime createdAt
    }
    MEDICAL_RECORD_ATTACHMENT {
        uuid id PK
        uuid hospitalId FK
        uuid medicalRecordId FK
        uuid uploadedByUserId FK
        string storageKey
        string originalFileName
        string mimeType
        bigint byteSize
        string sha256Hex
        datetime createdAt
    }
    PRESCRIPTION {
        uuid id PK
        uuid hospitalId FK
        uuid medicalRecordId FK
        uuid appointmentId FK
        uuid patientId FK
        uuid doctorId FK
        datetime signedAt
        string signatureStorageKeySnapshot
        string signedPdfStorageKey
        enum status
        datetime createdAt
        datetime updatedAt
    }
    PRESCRIPTION_ITEM {
        uuid id PK
        uuid hospitalId FK
        uuid prescriptionId FK
        uuid appointmentId FK
        uuid patientId FK
        uuid medicineId FK
        int lineNumber
        string dosage
        string frequency
        int durationDays
        string specialInstructions
        decimal quantity
        string quantityUnit
        datetime createdAt
    }
    MEDICINE {
        uuid id PK
        uuid hospitalId FK
        string name
        string searchName
        string form
        string strength
        string stockUnit
        decimal reorderLevel
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    MEDICINE_BATCH {
        uuid id PK
        uuid hospitalId FK
        uuid medicineId FK
        string batchNumber
        date manufacturedOn
        date expiresOn
        datetime firstReceivedAt
        decimal quantityOnHand
        decimal quantityQuarantined
        decimal unitCost
        decimal mrp
        datetime createdAt
        datetime updatedAt
    }
    INVENTORY_MOVEMENT {
        uuid id PK
        uuid hospitalId FK
        uuid batchId FK
        uuid actorUserId FK "nullable for expiry job"
        uuid prescriptionItemId FK
        string movementType
        decimal availableDelta
        decimal quarantinedDelta
        string reason
        string idempotencyKey
        datetime occurredAt
        datetime createdAt
    }
    LAB_TEST {
        uuid id PK
        uuid hospitalId FK
        string code
        string name
        string testType
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    LAB_REFERENCE_RANGE {
        uuid id PK
        uuid hospitalId FK
        uuid labTestId FK
        string analyteCode
        string analyteName
        string sexCategory
        int minAgeDays
        int maxAgeDays
        decimal lowerBound
        decimal upperBound
        string unit
        date effectiveFrom
        date effectiveTo
        datetime createdAt
    }
    LAB_ORDER {
        uuid id PK
        uuid hospitalId FK
        uuid medicalRecordId FK
        uuid appointmentId FK
        uuid patientId FK
        uuid orderedByUserId FK
        string status
        datetime sampleCollectedAt
        uuid sampleCollectedByUserId FK
        datetime processingStartedAt
        uuid processingStartedByUserId FK
        datetime createdAt
        datetime updatedAt
    }
    LAB_ORDER_TEST {
        uuid id PK
        uuid hospitalId FK
        uuid labOrderId FK
        uuid labTestId FK
        uuid appointmentId FK
        uuid patientId FK
        int lineNumber
        string status
        datetime createdAt
        datetime updatedAt
    }
    LAB_RESULT {
        uuid id PK
        uuid hospitalId FK
        uuid orderTestId FK
        uuid labTestId FK
        int revision
        string status
        uuid uploadedByUserId FK
        uuid reviewedByUserId FK
        datetime submittedAt
        datetime approvedAt
        uuid supersedesResultId FK
        bytes revisionReasonCiphertext
        bytes reviewerReasonCiphertext
        int encryptionKeyVersion
        datetime createdAt
        datetime updatedAt
    }
    LAB_RESULT_OBSERVATION {
        uuid id PK
        uuid hospitalId FK
        uuid labResultId FK
        uuid labTestId FK
        string analyteCode
        string analyteName
        decimal valueNumeric
        string valueText
        string unit
        uuid referenceRangeId FK
        decimal referenceLowerSnapshot
        decimal referenceUpperSnapshot
        string referenceUnitSnapshot
        string flag
        datetime createdAt
    }
    LAB_REPORT_ATTACHMENT {
        uuid id PK
        uuid hospitalId FK
        uuid labResultId FK
        uuid uploadedByUserId FK
        string storageKey
        string originalFileName
        string mimeType
        bigint byteSize
        string sha256Hex
        datetime createdAt
    }
    INVOICE {
        uuid id PK
        uuid hospitalId FK
        uuid appointmentId FK
        uuid patientId FK
        string status
        string currencyCode
        decimal subtotal
        decimal totalAmount
        datetime finalizedAt
        datetime paidAt
        uuid finalizedByUserId FK
        datetime createdAt
        datetime updatedAt
    }
    INVOICE_ITEM {
        uuid id PK
        uuid hospitalId FK
        uuid invoiceId FK
        uuid appointmentId FK
        uuid patientId FK
        string category
        string description
        decimal quantity
        decimal unitPrice
        decimal lineTotal
        uuid labOrderTestId FK
        uuid prescriptionItemId FK
        datetime createdAt
    }
    PAYMENT_ATTEMPT {
        uuid id PK
        uuid hospitalId FK
        uuid invoiceId FK
        string method
        string status
        decimal amount
        string currencyCode
        string providerAccountKey
        string providerPaymentId
        string idempotencyKey
        uuid createdByUserId FK
        datetime initiatedAt
        datetime verifiedAt
        string failureCode
        datetime createdAt
        datetime updatedAt
    }
    PAYMENT_WEBHOOK_RECEIPT {
        uuid id PK
        uuid hospitalId FK
        uuid paymentAttemptId FK
        string provider
        string providerAccountKey
        string providerEventId
        boolean signatureVerified
        datetime receivedAt
        datetime processedAt
        string processingResult
        string rawBodySha256
        datetime createdAt
    }
    NOTIFICATION {
        uuid id PK
        uuid hospitalId FK
        uuid recipientUserId FK
        string eventType
        uuid appointmentId FK
        uuid labResultId FK
        uuid prescriptionId FK
        uuid invoiceId FK
        uuid paymentAttemptId FK
        uuid medicineBatchId FK
        datetime createdAt
    }
    NOTIFICATION_PREFERENCE {
        uuid hospitalId PK
        uuid userId PK
        string channel PK
        boolean enabled
        datetime consentUpdatedAt
        datetime createdAt
        datetime updatedAt
    }
    NOTIFICATION_DELIVERY {
        uuid id PK
        uuid hospitalId FK
        uuid notificationId FK
        string channel
        string status
        string providerMessageId
        int attemptCount
        datetime queuedAt
        datetime sentAt
        datetime failedAt
        string sanitizedErrorCode
        datetime expiresAt
        datetime createdAt
        datetime updatedAt
    }
    AUDIT_LOG {
        uuid id PK
        uuid hospitalId FK
        uuid actorUserId FK
        string action
        string targetType
        uuid targetId
        string ipAddress
        uuid requestId
        datetime occurredAt
        datetime createdAt
    }
```

In this attribute view, `hospitalId` is also part of a composite same-tenant FK wherever the field-level proposal says so. `AuditLog.targetType/targetId` is the only intentional generic target without a foreign key; unique and partial indexes are listed in the proposal because Mermaid ER syntax does not express their predicates.
