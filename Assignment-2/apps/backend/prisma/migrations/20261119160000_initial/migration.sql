-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- Initial implementation of the approved schema baseline. The 14 additional
-- owner decisions remain pending; review deployment gates before shared use.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "btree_gist";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'HOSPITAL_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN', 'PHARMACIST', 'ACCOUNTANT', 'PATIENT');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "LabOrderStatus" AS ENUM ('ORDERED', 'SAMPLE_COLLECTED', 'PROCESSING', 'RESULTS_UPLOADED', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabTestStatus" AS ENUM ('PENDING', 'PROCESSING', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabResultStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ResultFlag" AS ENUM ('NORMAL', 'LOW', 'HIGH', 'ABNORMAL', 'UNCLASSIFIED');

-- CreateEnum
CREATE TYPE "AvailabilityExceptionKind" AS ENUM ('CLOSED', 'OVERRIDE_OPEN');

-- CreateEnum
CREATE TYPE "AddressKind" AS ENUM ('HOSPITAL', 'PATIENT');

-- CreateEnum
CREATE TYPE "MedicalEntryType" AS ENUM ('VITALS', 'CHIEF_COMPLAINT', 'SYMPTOMS', 'DIFFERENTIAL_DIAGNOSIS', 'CONFIRMED_DIAGNOSIS', 'TREATMENT_PLAN', 'ALLERGY', 'MEDICATION_HISTORY', 'VACCINATION', 'FAMILY_HISTORY', 'GENERAL_NOTE');

-- CreateEnum
CREATE TYPE "MedicineForm" AS ENUM ('TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'TOPICAL');

-- CreateEnum
CREATE TYPE "InventoryMovementType" AS ENUM ('RECEIPT', 'DISPENSE', 'QUARANTINE', 'RELEASE_FROM_QUARANTINE', 'ADJUSTMENT', 'WRITE_OFF');

-- CreateEnum
CREATE TYPE "ReferenceSexCategory" AS ENUM ('MALE', 'FEMALE', 'ANY');

-- CreateEnum
CREATE TYPE "PatientReferenceSex" AS ENUM ('MALE', 'FEMALE', 'UNKNOWN', 'NOT_SPECIFIED');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID');

-- CreateEnum
CREATE TYPE "InvoiceItemCategory" AS ENUM ('CONSULTATION', 'LAB', 'PHARMACY', 'ROOM');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('RAZORPAY', 'CASH', 'STRIPE');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('INITIATED', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "NotificationEventType" AS ENUM ('APPOINTMENT_CONFIRMED', 'APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H', 'LAB_RESULT_APPROVED', 'PRESCRIPTION_READY', 'INVOICE_GENERATED', 'PAYMENT_RECEIVED', 'LOW_STOCK', 'EMERGENCY_APPOINTMENT');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE');

-- CreateTable
CREATE TABLE "Hospital" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Hospital_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "emailNormalized" VARCHAR(320) GENERATED ALWAYS AS (lower(btrim("email"))) STORED NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "UserRole" NOT NULL,
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(32),
    "emailVerifiedAt" TIMESTAMPTZ(6),
    "phoneVerifiedAt" TIMESTAMPTZ(6),
    "canApproveLabReports" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Department" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(32),
    "description" VARCHAR(500),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Doctor" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "specialization" VARCHAR(120) NOT NULL,
    "licenseNumber" VARCHAR(80),
    "signatureStorageKey" VARCHAR(512),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Doctor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorDepartment" (
    "hospitalId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorDepartment_pkey" PRIMARY KEY ("hospitalId","doctorId","departmentId")
);

-- CreateTable
CREATE TABLE "Patient" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dateOfBirth" DATE,
    "sexForReferenceRange" "PatientReferenceSex",
    "deletedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Patient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Address" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "patientId" UUID,
    "kind" "AddressKind" NOT NULL,
    "label" VARCHAR(80),
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "line1" VARCHAR(200) NOT NULL,
    "line2" VARCHAR(200),
    "locality" VARCHAR(120),
    "city" VARCHAR(120) NOT NULL,
    "region" VARCHAR(120),
    "postalCode" VARCHAR(24),
    "countryCode" VARCHAR(2) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120),
    "floorLabel" VARCHAR(40),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bed" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Bed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BedAssignment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "bedId" UUID NOT NULL,
    "assignedByUserId" UUID NOT NULL,
    "releasedByUserId" UUID,
    "startedAt" TIMESTAMPTZ(6) NOT NULL,
    "endedAt" TIMESTAMPTZ(6),
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "BedAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorAvailability" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startLocalTime" TIME(0) NOT NULL,
    "endLocalTime" TIME(0) NOT NULL,
    "slotMinutes" INTEGER NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "DoctorAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorAvailabilityException" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "availabilityId" UUID NOT NULL,
    "exceptionDate" DATE NOT NULL,
    "kind" "AvailabilityExceptionKind" NOT NULL,
    "startLocalTime" TIME(0),
    "endLocalTime" TIME(0),
    "reason" VARCHAR(300),
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorAvailabilityException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Appointment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "startAt" TIMESTAMPTZ(6) NOT NULL,
    "endAt" TIMESTAMPTZ(6) NOT NULL,
    "scheduledTimezone" VARCHAR(64) NOT NULL,
    "startOffsetMinutes" INTEGER NOT NULL,
    "endOffsetMinutes" INTEGER NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" UUID NOT NULL,
    "statusChangedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ(6),
    "cancellationReason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "Appointment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppointmentReschedule" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "changedByUserId" UUID NOT NULL,
    "oldDoctorId" UUID NOT NULL,
    "oldDepartmentId" UUID NOT NULL,
    "oldStartAt" TIMESTAMPTZ(6) NOT NULL,
    "oldEndAt" TIMESTAMPTZ(6) NOT NULL,
    "oldScheduledTimezone" VARCHAR(64) NOT NULL,
    "oldStartOffsetMinutes" INTEGER NOT NULL,
    "oldEndOffsetMinutes" INTEGER NOT NULL,
    "newDoctorId" UUID NOT NULL,
    "newDepartmentId" UUID NOT NULL,
    "newStartAt" TIMESTAMPTZ(6) NOT NULL,
    "newEndAt" TIMESTAMPTZ(6) NOT NULL,
    "newScheduledTimezone" VARCHAR(64) NOT NULL,
    "newStartOffsetMinutes" INTEGER NOT NULL,
    "newEndOffsetMinutes" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppointmentReschedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecord" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "createdByDoctorId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordEntry" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "medicalRecordId" UUID NOT NULL,
    "authoredByUserId" UUID NOT NULL,
    "entryType" "MedicalEntryType" NOT NULL,
    "capturedAt" TIMESTAMPTZ(6) NOT NULL,
    "payloadCiphertext" BYTEA,
    "encryptionKeyVersion" INTEGER,
    "systolicMmHg" DECIMAL(6,2),
    "diastolicMmHg" DECIMAL(6,2),
    "pulseBpm" INTEGER,
    "temperatureC" DECIMAL(5,2),
    "spo2Percent" DECIMAL(5,2),
    "heightCm" DECIMAL(6,2),
    "weightKg" DECIMAL(7,3),
    "bmi" DECIMAL(7,2) GENERATED ALWAYS AS (
        CASE
            WHEN "heightCm" IS NOT NULL AND "weightKg" IS NOT NULL
            THEN round("weightKg" / (("heightCm" / 100) * ("heightCm" / 100)), 2)
            ELSE NULL
        END
    ) STORED,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecordEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordAmendment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "targetFieldPath" VARCHAR(200) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "previousValueCiphertext" BYTEA NOT NULL,
    "correctedValueCiphertext" BYTEA NOT NULL,
    "reasonCiphertext" BYTEA NOT NULL,
    "encryptionKeyVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecordAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicalRecordAttachment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "medicalRecordId" UUID NOT NULL,
    "uploadedByUserId" UUID NOT NULL,
    "storageKey" VARCHAR(512) NOT NULL,
    "originalFileName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(120) NOT NULL,
    "byteSize" BIGINT NOT NULL,
    "sha256Hex" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MedicalRecordAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Prescription" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "medicalRecordId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "signedAt" TIMESTAMPTZ(6),
    "signatureStorageKeySnapshot" VARCHAR(512),
    "signedPdfStorageKey" VARCHAR(512),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Prescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrescriptionItem" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "prescriptionId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "medicineId" UUID NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "dosage" VARCHAR(120) NOT NULL,
    "frequency" VARCHAR(80) NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "specialInstructions" VARCHAR(1000),
    "quantity" DECIMAL(12,3),
    "quantityUnit" VARCHAR(32),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrescriptionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Medicine" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "searchName" VARCHAR(200) NOT NULL,
    "form" "MedicineForm" NOT NULL,
    "strength" VARCHAR(80),
    "stockUnit" VARCHAR(32) NOT NULL,
    "reorderLevel" DECIMAL(12,3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Medicine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicineBatch" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "medicineId" UUID NOT NULL,
    "batchNumber" VARCHAR(80) NOT NULL,
    "manufacturedOn" DATE NOT NULL,
    "expiresOn" DATE NOT NULL,
    "firstReceivedAt" TIMESTAMPTZ(6) NOT NULL,
    "quantityOnHand" DECIMAL(12,3) NOT NULL,
    "quantityQuarantined" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "mrp" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "MedicineBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryMovement" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "actorUserId" UUID,
    "prescriptionItemId" UUID,
    "movementType" "InventoryMovementType" NOT NULL,
    "availableDelta" DECIMAL(12,3) NOT NULL,
    "quarantinedDelta" DECIMAL(12,3) NOT NULL,
    "reason" VARCHAR(500),
    "idempotencyKey" VARCHAR(100),
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabTest" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "testType" VARCHAR(80) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LabTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabReferenceRange" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "labTestId" UUID NOT NULL,
    "analyteCode" VARCHAR(80) NOT NULL,
    "analyteName" VARCHAR(160) NOT NULL,
    "sexCategory" "ReferenceSexCategory" NOT NULL,
    "minAgeDays" INTEGER,
    "maxAgeDays" INTEGER,
    "lowerBound" DECIMAL(14,5),
    "upperBound" DECIMAL(14,5),
    "unit" VARCHAR(32) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabReferenceRange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabOrder" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "medicalRecordId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "orderedByUserId" UUID NOT NULL,
    "status" "LabOrderStatus" NOT NULL,
    "sampleCollectedAt" TIMESTAMPTZ(6),
    "sampleCollectedByUserId" UUID,
    "processingStartedAt" TIMESTAMPTZ(6),
    "processingStartedByUserId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LabOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabOrderTest" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "labOrderId" UUID NOT NULL,
    "labTestId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "status" "LabTestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LabOrderTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabResult" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "orderTestId" UUID NOT NULL,
    "labTestId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "LabResultStatus" NOT NULL,
    "uploadedByUserId" UUID NOT NULL,
    "reviewedByUserId" UUID,
    "submittedAt" TIMESTAMPTZ(6),
    "approvedAt" TIMESTAMPTZ(6),
    "supersedesResultId" UUID,
    "revisionReasonCiphertext" BYTEA,
    "reviewerReasonCiphertext" BYTEA,
    "encryptionKeyVersion" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LabResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabResultObservation" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "labResultId" UUID NOT NULL,
    "labTestId" UUID NOT NULL,
    "analyteCode" VARCHAR(80) NOT NULL,
    "analyteName" VARCHAR(160) NOT NULL,
    "valueNumeric" DECIMAL(14,5),
    "valueText" VARCHAR(500),
    "unit" VARCHAR(32),
    "referenceRangeId" UUID,
    "referenceLowerSnapshot" DECIMAL(14,5),
    "referenceUpperSnapshot" DECIMAL(14,5),
    "referenceUnitSnapshot" VARCHAR(32),
    "flag" "ResultFlag" NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabResultObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabReportAttachment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "labResultId" UUID NOT NULL,
    "uploadedByUserId" UUID NOT NULL,
    "storageKey" VARCHAR(512) NOT NULL,
    "originalFileName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(120) NOT NULL,
    "byteSize" BIGINT NOT NULL,
    "sha256Hex" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabReportAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "currencyCode" VARCHAR(3) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "finalizedAt" TIMESTAMPTZ(6),
    "paidAt" TIMESTAMPTZ(6),
    "finalizedByUserId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceItem" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "appointmentId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "category" "InvoiceItemCategory" NOT NULL,
    "description" VARCHAR(250) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "lineTotal" DECIMAL(12,2) NOT NULL,
    "labOrderTestId" UUID,
    "prescriptionItemId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'INITIATED',
    "amount" DECIMAL(12,2) NOT NULL,
    "currencyCode" VARCHAR(3) NOT NULL,
    "providerAccountKey" VARCHAR(80),
    "providerPaymentId" VARCHAR(120),
    "idempotencyKey" VARCHAR(120),
    "createdByUserId" UUID,
    "initiatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMPTZ(6),
    "failureCode" VARCHAR(80),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookReceipt" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "paymentAttemptId" UUID,
    "provider" "PaymentMethod" NOT NULL,
    "providerAccountKey" VARCHAR(80) NOT NULL,
    "providerEventId" VARCHAR(160) NOT NULL,
    "signatureVerified" BOOLEAN NOT NULL,
    "receivedAt" TIMESTAMPTZ(6) NOT NULL,
    "processedAt" TIMESTAMPTZ(6),
    "processingResult" VARCHAR(80),
    "rawBodySha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentWebhookReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "recipientUserId" UUID NOT NULL,
    "eventType" "NotificationEventType" NOT NULL,
    "appointmentId" UUID,
    "labResultId" UUID,
    "prescriptionId" UUID,
    "invoiceId" UUID,
    "paymentAttemptId" UUID,
    "medicineBatchId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "hospitalId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "consentUpdatedAt" TIMESTAMPTZ(6),
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("hospitalId","userId","channel")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "notificationId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "providerMessageId" VARCHAR(160),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "queuedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(6),
    "failedAt" TIMESTAMPTZ(6),
    "sanitizedErrorCode" VARCHAR(80),
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "actorUserId" UUID,
    "action" "AuditAction" NOT NULL,
    "targetType" VARCHAR(80) NOT NULL,
    "targetId" UUID NOT NULL,
    "ipAddress" INET,
    "requestId" UUID,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Hospital_slug_key" ON "Hospital"("slug");

-- CreateIndex
CREATE INDEX "Hospital_isActive_idx" ON "Hospital"("isActive");

-- CreateIndex
CREATE INDEX "User_hospitalId_role_isActive_idx" ON "User"("hospitalId", "role", "isActive");

-- CreateIndex
CREATE INDEX "User_hospitalId_phone_idx" ON "User"("hospitalId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "User_hospitalId_id_key" ON "User"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "User_hospitalId_emailNormalized_key" ON "User"("hospitalId", "emailNormalized");

-- CreateIndex
CREATE INDEX "Department_hospitalId_isActive_name_idx" ON "Department"("hospitalId", "isActive", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_hospitalId_id_key" ON "Department"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Department_hospitalId_name_key" ON "Department"("hospitalId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_hospitalId_code_key" ON "Department"("hospitalId", "code");

-- CreateIndex
CREATE INDEX "Doctor_hospitalId_specialization_isActive_idx" ON "Doctor"("hospitalId", "specialization", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_hospitalId_id_key" ON "Doctor"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_hospitalId_userId_key" ON "Doctor"("hospitalId", "userId");

-- CreateIndex
CREATE INDEX "DoctorDepartment_hospitalId_departmentId_doctorId_idx" ON "DoctorDepartment"("hospitalId", "departmentId", "doctorId");

-- CreateIndex
CREATE INDEX "Patient_hospitalId_dateOfBirth_idx" ON "Patient"("hospitalId", "dateOfBirth");

-- CreateIndex
CREATE UNIQUE INDEX "Patient_hospitalId_id_key" ON "Patient"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Patient_hospitalId_userId_key" ON "Patient"("hospitalId", "userId");

-- CreateIndex
CREATE INDEX "Address_hospitalId_patientId_idx" ON "Address"("hospitalId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "Address_hospitalId_id_key" ON "Address"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "Room_hospitalId_isActive_idx" ON "Room"("hospitalId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Room_hospitalId_id_key" ON "Room"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Room_hospitalId_code_key" ON "Room"("hospitalId", "code");

-- CreateIndex
CREATE INDEX "Bed_hospitalId_roomId_isActive_idx" ON "Bed"("hospitalId", "roomId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Bed_hospitalId_id_key" ON "Bed"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Bed_hospitalId_roomId_label_key" ON "Bed"("hospitalId", "roomId", "label");

-- CreateIndex
CREATE INDEX "BedAssignment_hospitalId_patientId_startedAt_idx" ON "BedAssignment"("hospitalId", "patientId", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "BedAssignment_hospitalId_bedId_startedAt_idx" ON "BedAssignment"("hospitalId", "bedId", "startedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "BedAssignment_hospitalId_id_key" ON "BedAssignment"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "DoctorAvailability_hospitalId_doctorId_departmentId_weekday_idx" ON "DoctorAvailability"("hospitalId", "doctorId", "departmentId", "weekday", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorAvailability_hospitalId_id_key" ON "DoctorAvailability"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "DoctorAvailabilityException_hospitalId_availabilityId_excep_idx" ON "DoctorAvailabilityException"("hospitalId", "availabilityId", "exceptionDate");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorAvailabilityException_hospitalId_id_key" ON "DoctorAvailabilityException"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorAvailabilityException_hospitalId_availabilityId_excep_key" ON "DoctorAvailabilityException"("hospitalId", "availabilityId", "exceptionDate");

-- CreateIndex
CREATE INDEX "Appointment_hospitalId_doctorId_startAt_idx" ON "Appointment"("hospitalId", "doctorId", "startAt");

-- CreateIndex
CREATE INDEX "Appointment_hospitalId_patientId_startAt_idx" ON "Appointment"("hospitalId", "patientId", "startAt");

-- CreateIndex
CREATE INDEX "Appointment_hospitalId_departmentId_startAt_idx" ON "Appointment"("hospitalId", "departmentId", "startAt");

-- CreateIndex
CREATE INDEX "Appointment_hospitalId_status_startAt_idx" ON "Appointment"("hospitalId", "status", "startAt");

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_hospitalId_id_key" ON "Appointment"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_hospitalId_id_patientId_key" ON "Appointment"("hospitalId", "id", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_hospitalId_id_patientId_doctorId_key" ON "Appointment"("hospitalId", "id", "patientId", "doctorId");

-- CreateIndex
CREATE INDEX "AppointmentReschedule_hospitalId_appointmentId_createdAt_idx" ON "AppointmentReschedule"("hospitalId", "appointmentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AppointmentReschedule_hospitalId_id_key" ON "AppointmentReschedule"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecord_hospitalId_id_key" ON "MedicalRecord"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecord_hospitalId_appointmentId_key" ON "MedicalRecord"("hospitalId", "appointmentId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecord_hospitalId_id_appointmentId_key" ON "MedicalRecord"("hospitalId", "id", "appointmentId");

-- CreateIndex
CREATE INDEX "MedicalRecordEntry_hospitalId_medicalRecordId_capturedAt_idx" ON "MedicalRecordEntry"("hospitalId", "medicalRecordId", "capturedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordEntry_hospitalId_id_key" ON "MedicalRecordEntry"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "MedicalRecordAmendment_hospitalId_entryId_createdAt_idx" ON "MedicalRecordAmendment"("hospitalId", "entryId", "createdAt");

-- CreateIndex
CREATE INDEX "MedicalRecordAmendment_hospitalId_createdByUserId_createdAt_idx" ON "MedicalRecordAmendment"("hospitalId", "createdByUserId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordAmendment_hospitalId_id_key" ON "MedicalRecordAmendment"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordAmendment_hospitalId_entryId_targetFieldPath_s_key" ON "MedicalRecordAmendment"("hospitalId", "entryId", "targetFieldPath", "sequence");

-- CreateIndex
CREATE INDEX "MedicalRecordAttachment_hospitalId_medicalRecordId_createdA_idx" ON "MedicalRecordAttachment"("hospitalId", "medicalRecordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MedicalRecordAttachment_hospitalId_id_key" ON "MedicalRecordAttachment"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "Prescription_hospitalId_medicalRecordId_createdAt_idx" ON "Prescription"("hospitalId", "medicalRecordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Prescription_hospitalId_id_key" ON "Prescription"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Prescription_hospitalId_id_appointmentId_patientId_key" ON "Prescription"("hospitalId", "id", "appointmentId", "patientId");

-- CreateIndex
CREATE INDEX "PrescriptionItem_hospitalId_medicineId_idx" ON "PrescriptionItem"("hospitalId", "medicineId");

-- CreateIndex
CREATE UNIQUE INDEX "PrescriptionItem_hospitalId_id_key" ON "PrescriptionItem"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PrescriptionItem_hospitalId_id_appointmentId_patientId_key" ON "PrescriptionItem"("hospitalId", "id", "appointmentId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "PrescriptionItem_hospitalId_prescriptionId_lineNumber_key" ON "PrescriptionItem"("hospitalId", "prescriptionId", "lineNumber");

-- CreateIndex
CREATE INDEX "Medicine_hospitalId_searchName_idx" ON "Medicine"("hospitalId", "searchName");

-- CreateIndex
CREATE INDEX "Medicine_hospitalId_isActive_name_idx" ON "Medicine"("hospitalId", "isActive", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Medicine_hospitalId_id_key" ON "Medicine"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "MedicineBatch_hospitalId_medicineId_firstReceivedAt_idx" ON "MedicineBatch"("hospitalId", "medicineId", "firstReceivedAt");

-- CreateIndex
CREATE INDEX "MedicineBatch_hospitalId_expiresOn_idx" ON "MedicineBatch"("hospitalId", "expiresOn");

-- CreateIndex
CREATE UNIQUE INDEX "MedicineBatch_hospitalId_id_key" ON "MedicineBatch"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MedicineBatch_hospitalId_medicineId_batchNumber_key" ON "MedicineBatch"("hospitalId", "medicineId", "batchNumber");

-- CreateIndex
CREATE INDEX "InventoryMovement_hospitalId_batchId_occurredAt_idx" ON "InventoryMovement"("hospitalId", "batchId", "occurredAt");

-- CreateIndex
CREATE INDEX "InventoryMovement_hospitalId_movementType_occurredAt_idx" ON "InventoryMovement"("hospitalId", "movementType", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryMovement_hospitalId_id_key" ON "InventoryMovement"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryMovement_hospitalId_idempotencyKey_key" ON "InventoryMovement"("hospitalId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "LabTest_hospitalId_name_idx" ON "LabTest"("hospitalId", "name");

-- CreateIndex
CREATE INDEX "LabTest_hospitalId_isActive_idx" ON "LabTest"("hospitalId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "LabTest_hospitalId_id_key" ON "LabTest"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LabTest_hospitalId_code_key" ON "LabTest"("hospitalId", "code");

-- CreateIndex
CREATE INDEX "LabReferenceRange_hospitalId_labTestId_analyteCode_sexCateg_idx" ON "LabReferenceRange"("hospitalId", "labTestId", "analyteCode", "sexCategory", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "LabReferenceRange_hospitalId_id_key" ON "LabReferenceRange"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LabReferenceRange_hospitalId_id_labTestId_analyteCode_key" ON "LabReferenceRange"("hospitalId", "id", "labTestId", "analyteCode");

-- CreateIndex
CREATE INDEX "LabOrder_hospitalId_status_createdAt_idx" ON "LabOrder"("hospitalId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "LabOrder_hospitalId_medicalRecordId_idx" ON "LabOrder"("hospitalId", "medicalRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrder_hospitalId_id_key" ON "LabOrder"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrder_hospitalId_id_appointmentId_patientId_key" ON "LabOrder"("hospitalId", "id", "appointmentId", "patientId");

-- CreateIndex
CREATE INDEX "LabOrderTest_hospitalId_labTestId_idx" ON "LabOrderTest"("hospitalId", "labTestId");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderTest_hospitalId_id_key" ON "LabOrderTest"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderTest_hospitalId_id_labTestId_key" ON "LabOrderTest"("hospitalId", "id", "labTestId");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderTest_hospitalId_id_appointmentId_patientId_key" ON "LabOrderTest"("hospitalId", "id", "appointmentId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "LabOrderTest_hospitalId_labOrderId_lineNumber_key" ON "LabOrderTest"("hospitalId", "labOrderId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "LabResult_hospitalId_id_key" ON "LabResult"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LabResult_hospitalId_id_labTestId_key" ON "LabResult"("hospitalId", "id", "labTestId");

-- CreateIndex
CREATE UNIQUE INDEX "LabResult_hospitalId_id_orderTestId_labTestId_key" ON "LabResult"("hospitalId", "id", "orderTestId", "labTestId");

-- CreateIndex
CREATE UNIQUE INDEX "LabResult_hospitalId_orderTestId_revision_key" ON "LabResult"("hospitalId", "orderTestId", "revision");

-- CreateIndex
CREATE INDEX "LabResultObservation_hospitalId_labResultId_analyteCode_idx" ON "LabResultObservation"("hospitalId", "labResultId", "analyteCode");

-- CreateIndex
CREATE UNIQUE INDEX "LabResultObservation_hospitalId_id_key" ON "LabResultObservation"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "LabReportAttachment_hospitalId_labResultId_idx" ON "LabReportAttachment"("hospitalId", "labResultId");

-- CreateIndex
CREATE UNIQUE INDEX "LabReportAttachment_hospitalId_id_key" ON "LabReportAttachment"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "Invoice_hospitalId_patientId_status_createdAt_idx" ON "Invoice"("hospitalId", "patientId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hospitalId_id_key" ON "Invoice"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hospitalId_appointmentId_key" ON "Invoice"("hospitalId", "appointmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hospitalId_appointmentId_patientId_key" ON "Invoice"("hospitalId", "appointmentId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hospitalId_id_appointmentId_patientId_key" ON "Invoice"("hospitalId", "id", "appointmentId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hospitalId_id_totalAmount_currencyCode_key" ON "Invoice"("hospitalId", "id", "totalAmount", "currencyCode");

-- CreateIndex
CREATE INDEX "InvoiceItem_hospitalId_invoiceId_idx" ON "InvoiceItem"("hospitalId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceItem_hospitalId_id_key" ON "InvoiceItem"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "PaymentAttempt_hospitalId_invoiceId_createdAt_idx" ON "PaymentAttempt"("hospitalId", "invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentAttempt_hospitalId_status_createdAt_idx" ON "PaymentAttempt"("hospitalId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_hospitalId_id_key" ON "PaymentAttempt"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_hospitalId_method_idempotencyKey_key" ON "PaymentAttempt"("hospitalId", "method", "idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentWebhookReceipt_hospitalId_receivedAt_idx" ON "PaymentWebhookReceipt"("hospitalId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookReceipt_hospitalId_id_key" ON "PaymentWebhookReceipt"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookReceipt_provider_providerAccountKey_providerE_key" ON "PaymentWebhookReceipt"("provider", "providerAccountKey", "providerEventId");

-- CreateIndex
CREATE INDEX "Notification_hospitalId_recipientUserId_createdAt_idx" ON "Notification"("hospitalId", "recipientUserId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Notification_hospitalId_eventType_createdAt_idx" ON "Notification"("hospitalId", "eventType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_hospitalId_id_key" ON "Notification"("hospitalId", "id");

-- CreateIndex
CREATE INDEX "NotificationDelivery_hospitalId_status_queuedAt_idx" ON "NotificationDelivery"("hospitalId", "status", "queuedAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_hospitalId_expiresAt_idx" ON "NotificationDelivery"("hospitalId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_hospitalId_id_key" ON "NotificationDelivery"("hospitalId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_hospitalId_notificationId_channel_key" ON "NotificationDelivery"("hospitalId", "notificationId", "channel");

-- CreateIndex
CREATE INDEX "AuditLog_hospitalId_targetType_targetId_occurredAt_idx" ON "AuditLog"("hospitalId", "targetType", "targetId", "occurredAt");

-- CreateIndex
CREATE INDEX "AuditLog_hospitalId_actorUserId_occurredAt_idx" ON "AuditLog"("hospitalId", "actorUserId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_hospitalId_id_key" ON "AuditLog"("hospitalId", "id");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_hospitalId_userId_fkey" FOREIGN KEY ("hospitalId", "userId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorDepartment" ADD CONSTRAINT "DoctorDepartment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorDepartment" ADD CONSTRAINT "DoctorDepartment_hospitalId_doctorId_fkey" FOREIGN KEY ("hospitalId", "doctorId") REFERENCES "Doctor"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorDepartment" ADD CONSTRAINT "DoctorDepartment_hospitalId_departmentId_fkey" FOREIGN KEY ("hospitalId", "departmentId") REFERENCES "Department"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_hospitalId_userId_fkey" FOREIGN KEY ("hospitalId", "userId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_hospitalId_patientId_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bed" ADD CONSTRAINT "Bed_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bed" ADD CONSTRAINT "Bed_hospitalId_roomId_fkey" FOREIGN KEY ("hospitalId", "roomId") REFERENCES "Room"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BedAssignment" ADD CONSTRAINT "BedAssignment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BedAssignment" ADD CONSTRAINT "BedAssignment_hospitalId_patientId_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BedAssignment" ADD CONSTRAINT "BedAssignment_hospitalId_bedId_fkey" FOREIGN KEY ("hospitalId", "bedId") REFERENCES "Bed"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BedAssignment" ADD CONSTRAINT "BedAssignment_hospitalId_assignedByUserId_fkey" FOREIGN KEY ("hospitalId", "assignedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BedAssignment" ADD CONSTRAINT "BedAssignment_hospitalId_releasedByUserId_fkey" FOREIGN KEY ("hospitalId", "releasedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorAvailability" ADD CONSTRAINT "DoctorAvailability_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorAvailability" ADD CONSTRAINT "DoctorAvailability_hospitalId_doctorId_departmentId_fkey" FOREIGN KEY ("hospitalId", "doctorId", "departmentId") REFERENCES "DoctorDepartment"("hospitalId", "doctorId", "departmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorAvailabilityException" ADD CONSTRAINT "DoctorAvailabilityException_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorAvailabilityException" ADD CONSTRAINT "DoctorAvailabilityException_hospitalId_availabilityId_fkey" FOREIGN KEY ("hospitalId", "availabilityId") REFERENCES "DoctorAvailability"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorAvailabilityException" ADD CONSTRAINT "DoctorAvailabilityException_hospitalId_createdByUserId_fkey" FOREIGN KEY ("hospitalId", "createdByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_doctorId_fkey" FOREIGN KEY ("hospitalId", "doctorId") REFERENCES "Doctor"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_patientId_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_departmentId_fkey" FOREIGN KEY ("hospitalId", "departmentId") REFERENCES "Department"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_doctorId_departmentId_fkey" FOREIGN KEY ("hospitalId", "doctorId", "departmentId") REFERENCES "DoctorDepartment"("hospitalId", "doctorId", "departmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_hospitalId_createdByUserId_fkey" FOREIGN KEY ("hospitalId", "createdByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentReschedule" ADD CONSTRAINT "AppointmentReschedule_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentReschedule" ADD CONSTRAINT "AppointmentReschedule_hospitalId_appointmentId_fkey" FOREIGN KEY ("hospitalId", "appointmentId") REFERENCES "Appointment"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentReschedule" ADD CONSTRAINT "AppointmentReschedule_hospitalId_changedByUserId_fkey" FOREIGN KEY ("hospitalId", "changedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentReschedule" ADD CONSTRAINT "AppointmentReschedule_hospitalId_oldDoctorId_oldDepartment_fkey" FOREIGN KEY ("hospitalId", "oldDoctorId", "oldDepartmentId") REFERENCES "DoctorDepartment"("hospitalId", "doctorId", "departmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentReschedule" ADD CONSTRAINT "AppointmentReschedule_hospitalId_newDoctorId_newDepartment_fkey" FOREIGN KEY ("hospitalId", "newDoctorId", "newDepartmentId") REFERENCES "DoctorDepartment"("hospitalId", "doctorId", "departmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_hospitalId_appointmentId_fkey" FOREIGN KEY ("hospitalId", "appointmentId") REFERENCES "Appointment"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecord" ADD CONSTRAINT "MedicalRecord_hospitalId_createdByDoctorId_fkey" FOREIGN KEY ("hospitalId", "createdByDoctorId") REFERENCES "Doctor"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordEntry" ADD CONSTRAINT "MedicalRecordEntry_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordEntry" ADD CONSTRAINT "MedicalRecordEntry_hospitalId_medicalRecordId_fkey" FOREIGN KEY ("hospitalId", "medicalRecordId") REFERENCES "MedicalRecord"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordEntry" ADD CONSTRAINT "MedicalRecordEntry_hospitalId_authoredByUserId_fkey" FOREIGN KEY ("hospitalId", "authoredByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAmendment" ADD CONSTRAINT "MedicalRecordAmendment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAmendment" ADD CONSTRAINT "MedicalRecordAmendment_hospitalId_entryId_fkey" FOREIGN KEY ("hospitalId", "entryId") REFERENCES "MedicalRecordEntry"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAmendment" ADD CONSTRAINT "MedicalRecordAmendment_hospitalId_createdByUserId_fkey" FOREIGN KEY ("hospitalId", "createdByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAttachment" ADD CONSTRAINT "MedicalRecordAttachment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAttachment" ADD CONSTRAINT "MedicalRecordAttachment_hospitalId_medicalRecordId_fkey" FOREIGN KEY ("hospitalId", "medicalRecordId") REFERENCES "MedicalRecord"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicalRecordAttachment" ADD CONSTRAINT "MedicalRecordAttachment_hospitalId_uploadedByUserId_fkey" FOREIGN KEY ("hospitalId", "uploadedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_hospitalId_medicalRecordId_appointmentId_fkey" FOREIGN KEY ("hospitalId", "medicalRecordId", "appointmentId") REFERENCES "MedicalRecord"("hospitalId", "id", "appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_hospitalId_appointmentId_patientId_fkey" FOREIGN KEY ("hospitalId", "appointmentId", "patientId") REFERENCES "Appointment"("hospitalId", "id", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_hospitalId_patientId_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_hospitalId_doctorId_fkey" FOREIGN KEY ("hospitalId", "doctorId") REFERENCES "Doctor"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_hospitalId_prescriptionId_appointmentId_p_fkey" FOREIGN KEY ("hospitalId", "prescriptionId", "appointmentId", "patientId") REFERENCES "Prescription"("hospitalId", "id", "appointmentId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_hospitalId_medicineId_fkey" FOREIGN KEY ("hospitalId", "medicineId") REFERENCES "Medicine"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Medicine" ADD CONSTRAINT "Medicine_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineBatch" ADD CONSTRAINT "MedicineBatch_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineBatch" ADD CONSTRAINT "MedicineBatch_hospitalId_medicineId_fkey" FOREIGN KEY ("hospitalId", "medicineId") REFERENCES "Medicine"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_hospitalId_batchId_fkey" FOREIGN KEY ("hospitalId", "batchId") REFERENCES "MedicineBatch"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_hospitalId_actorUserId_fkey" FOREIGN KEY ("hospitalId", "actorUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_hospitalId_prescriptionItemId_fkey" FOREIGN KEY ("hospitalId", "prescriptionItemId") REFERENCES "PrescriptionItem"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabTest" ADD CONSTRAINT "LabTest_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabReferenceRange" ADD CONSTRAINT "LabReferenceRange_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabReferenceRange" ADD CONSTRAINT "LabReferenceRange_hospitalId_labTestId_fkey" FOREIGN KEY ("hospitalId", "labTestId") REFERENCES "LabTest"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_medicalRecordId_appointmentId_fkey" FOREIGN KEY ("hospitalId", "medicalRecordId", "appointmentId") REFERENCES "MedicalRecord"("hospitalId", "id", "appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_appointmentId_patientId_fkey" FOREIGN KEY ("hospitalId", "appointmentId", "patientId") REFERENCES "Appointment"("hospitalId", "id", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_orderedByUserId_fkey" FOREIGN KEY ("hospitalId", "orderedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_sampleCollectedByUserId_fkey" FOREIGN KEY ("hospitalId", "sampleCollectedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_hospitalId_processingStartedByUserId_fkey" FOREIGN KEY ("hospitalId", "processingStartedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderTest" ADD CONSTRAINT "LabOrderTest_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderTest" ADD CONSTRAINT "LabOrderTest_hospitalId_labOrderId_appointmentId_patientId_fkey" FOREIGN KEY ("hospitalId", "labOrderId", "appointmentId", "patientId") REFERENCES "LabOrder"("hospitalId", "id", "appointmentId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabOrderTest" ADD CONSTRAINT "LabOrderTest_hospitalId_labTestId_fkey" FOREIGN KEY ("hospitalId", "labTestId") REFERENCES "LabTest"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_hospitalId_orderTestId_labTestId_fkey" FOREIGN KEY ("hospitalId", "orderTestId", "labTestId") REFERENCES "LabOrderTest"("hospitalId", "id", "labTestId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_hospitalId_uploadedByUserId_fkey" FOREIGN KEY ("hospitalId", "uploadedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_hospitalId_reviewedByUserId_fkey" FOREIGN KEY ("hospitalId", "reviewedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_hospitalId_supersedesResultId_orderTestId_labTes_fkey" FOREIGN KEY ("hospitalId", "supersedesResultId", "orderTestId", "labTestId") REFERENCES "LabResult"("hospitalId", "id", "orderTestId", "labTestId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultObservation" ADD CONSTRAINT "LabResultObservation_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultObservation" ADD CONSTRAINT "LabResultObservation_hospitalId_labResultId_labTestId_fkey" FOREIGN KEY ("hospitalId", "labResultId", "labTestId") REFERENCES "LabResult"("hospitalId", "id", "labTestId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabResultObservation" ADD CONSTRAINT "LabResultObservation_hospitalId_referenceRangeId_labTestId_fkey" FOREIGN KEY ("hospitalId", "referenceRangeId", "labTestId", "analyteCode") REFERENCES "LabReferenceRange"("hospitalId", "id", "labTestId", "analyteCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabReportAttachment" ADD CONSTRAINT "LabReportAttachment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabReportAttachment" ADD CONSTRAINT "LabReportAttachment_hospitalId_labResultId_fkey" FOREIGN KEY ("hospitalId", "labResultId") REFERENCES "LabResult"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LabReportAttachment" ADD CONSTRAINT "LabReportAttachment_hospitalId_uploadedByUserId_fkey" FOREIGN KEY ("hospitalId", "uploadedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hospitalId_appointmentId_patientId_fkey" FOREIGN KEY ("hospitalId", "appointmentId", "patientId") REFERENCES "Appointment"("hospitalId", "id", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hospitalId_patientId_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hospitalId_finalizedByUserId_fkey" FOREIGN KEY ("hospitalId", "finalizedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_hospitalId_invoiceId_appointmentId_patientId_fkey" FOREIGN KEY ("hospitalId", "invoiceId", "appointmentId", "patientId") REFERENCES "Invoice"("hospitalId", "id", "appointmentId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_hospitalId_labOrderTestId_appointmentId_patien_fkey" FOREIGN KEY ("hospitalId", "labOrderTestId", "appointmentId", "patientId") REFERENCES "LabOrderTest"("hospitalId", "id", "appointmentId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_hospitalId_prescriptionItemId_appointmentId_pa_fkey" FOREIGN KEY ("hospitalId", "prescriptionItemId", "appointmentId", "patientId") REFERENCES "PrescriptionItem"("hospitalId", "id", "appointmentId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_hospitalId_invoiceId_amount_currencyCode_fkey" FOREIGN KEY ("hospitalId", "invoiceId", "amount", "currencyCode") REFERENCES "Invoice"("hospitalId", "id", "totalAmount", "currencyCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_hospitalId_createdByUserId_fkey" FOREIGN KEY ("hospitalId", "createdByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentWebhookReceipt" ADD CONSTRAINT "PaymentWebhookReceipt_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentWebhookReceipt" ADD CONSTRAINT "PaymentWebhookReceipt_hospitalId_paymentAttemptId_fkey" FOREIGN KEY ("hospitalId", "paymentAttemptId") REFERENCES "PaymentAttempt"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_recipientUserId_fkey" FOREIGN KEY ("hospitalId", "recipientUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_appointmentId_fkey" FOREIGN KEY ("hospitalId", "appointmentId") REFERENCES "Appointment"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_labResultId_fkey" FOREIGN KEY ("hospitalId", "labResultId") REFERENCES "LabResult"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_prescriptionId_fkey" FOREIGN KEY ("hospitalId", "prescriptionId") REFERENCES "Prescription"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_invoiceId_fkey" FOREIGN KEY ("hospitalId", "invoiceId") REFERENCES "Invoice"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_paymentAttemptId_fkey" FOREIGN KEY ("hospitalId", "paymentAttemptId") REFERENCES "PaymentAttempt"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hospitalId_medicineBatchId_fkey" FOREIGN KEY ("hospitalId", "medicineBatchId") REFERENCES "MedicineBatch"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_hospitalId_userId_fkey" FOREIGN KEY ("hospitalId", "userId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_hospitalId_notificationId_fkey" FOREIGN KEY ("hospitalId", "notificationId") REFERENCES "Notification"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_hospitalId_actorUserId_fkey" FOREIGN KEY ("hospitalId", "actorUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Proposal-only integrity rules. These remain gated on owner approval.
CREATE UNIQUE INDEX "Address_one_primary_hospital"
    ON "Address" ("hospitalId")
    WHERE "kind" = 'HOSPITAL' AND "isPrimary";
CREATE UNIQUE INDEX "Address_one_primary_patient"
    ON "Address" ("hospitalId", "patientId")
    WHERE "kind" = 'PATIENT' AND "isPrimary";

CREATE UNIQUE INDEX "BedAssignment_one_active_per_bed"
    ON "BedAssignment" ("hospitalId", "bedId")
    WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX "BedAssignment_one_active_per_patient"
    ON "BedAssignment" ("hospitalId", "patientId")
    WHERE "endedAt" IS NULL;

CREATE UNIQUE INDEX "LabResult_one_successor"
    ON "LabResult" ("hospitalId", "supersedesResultId")
    WHERE "supersedesResultId" IS NOT NULL;
CREATE UNIQUE INDEX "PaymentAttempt_one_success_per_invoice"
    ON "PaymentAttempt" ("hospitalId", "invoiceId")
    WHERE "status" = 'SUCCEEDED';

ALTER TABLE "User"
    ADD CONSTRAINT "User_email_nonblank" CHECK (length(btrim("email")) > 0),
    ADD CONSTRAINT "User_lab_approval_role" CHECK (NOT "canApproveLabReports" OR "role" = 'LAB_TECHNICIAN');

ALTER TABLE "Address"
    ADD CONSTRAINT "Address_owner_kind" CHECK (
        ("kind" = 'HOSPITAL' AND "patientId" IS NULL)
        OR ("kind" = 'PATIENT' AND "patientId" IS NOT NULL)
    ),
    ADD CONSTRAINT "Address_country_code" CHECK ("countryCode" ~ '^[A-Z]{2}$');

ALTER TABLE "BedAssignment"
    ADD CONSTRAINT "BedAssignment_interval" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt");

ALTER TABLE "DoctorAvailability"
    ADD CONSTRAINT "DoctorAvailability_weekday" CHECK ("weekday" BETWEEN 1 AND 7),
    ADD CONSTRAINT "DoctorAvailability_time_order" CHECK ("startLocalTime" < "endLocalTime"),
    ADD CONSTRAINT "DoctorAvailability_slot_positive" CHECK ("slotMinutes" > 0),
    ADD CONSTRAINT "DoctorAvailability_date_order" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom");

ALTER TABLE "DoctorAvailability"
    ADD CONSTRAINT "DoctorAvailability_no_overlap"
    EXCLUDE USING gist (
        "hospitalId" WITH =,
        "doctorId" WITH =,
        "weekday" WITH =,
        daterange("effectiveFrom", "effectiveTo", '[]') WITH &&,
        int4range(
            extract(epoch FROM "startLocalTime")::integer,
            extract(epoch FROM "endLocalTime")::integer,
            '[)'
        ) WITH &&
    )
    WHERE ("isActive");

ALTER TABLE "DoctorAvailabilityException"
    ADD CONSTRAINT "DoctorAvailabilityException_kind_times" CHECK (
        ("kind" = 'CLOSED' AND "startLocalTime" IS NULL AND "endLocalTime" IS NULL)
        OR ("kind" = 'OVERRIDE_OPEN' AND "startLocalTime" IS NOT NULL
            AND "endLocalTime" IS NOT NULL AND "startLocalTime" < "endLocalTime")
    );

CREATE OR REPLACE FUNCTION "medcore_validate_availability_exception"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    schedule_active boolean;
    schedule_from date;
    schedule_to date;
BEGIN
    SELECT "isActive", "effectiveFrom", "effectiveTo"
      INTO schedule_active, schedule_from, schedule_to
      FROM "DoctorAvailability"
     WHERE "hospitalId" = NEW."hospitalId"
       AND "id" = NEW."availabilityId"
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'availability schedule not found'
            USING ERRCODE = '23503';
    END IF;

    IF NEW."exceptionDate" < schedule_from
       OR (schedule_to IS NOT NULL AND NEW."exceptionDate" > schedule_to) THEN
        RAISE EXCEPTION 'exception date is outside the schedule effective range'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."kind" = 'OVERRIDE_OPEN' AND NOT schedule_active THEN
        RAISE EXCEPTION 'OVERRIDE_OPEN requires an active recurring schedule'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "DoctorAvailabilityException_validate"
    BEFORE INSERT OR UPDATE OF "availabilityId", "exceptionDate", "kind", "startLocalTime", "endLocalTime"
    ON "DoctorAvailabilityException"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_availability_exception"();

CREATE OR REPLACE FUNCTION "medcore_prevent_stranded_exceptions"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM "DoctorAvailabilityException" e
         WHERE e."hospitalId" = NEW."hospitalId"
           AND e."availabilityId" = NEW."id"
           AND (
               e."exceptionDate" < NEW."effectiveFrom"
               OR (NEW."effectiveTo" IS NOT NULL AND e."exceptionDate" > NEW."effectiveTo")
           )
    ) THEN
        RAISE EXCEPTION 'schedule effective-range change would strand an exception'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "DoctorAvailability_prevent_stranded_exceptions"
    BEFORE UPDATE OF "effectiveFrom", "effectiveTo"
    ON "DoctorAvailability"
    FOR EACH ROW EXECUTE FUNCTION "medcore_prevent_stranded_exceptions"();

ALTER TABLE "Appointment"
    ADD CONSTRAINT "Appointment_interval" CHECK ("startAt" < "endAt"),
    ADD CONSTRAINT "Appointment_start_offset" CHECK ("startOffsetMinutes" BETWEEN -840 AND 840),
    ADD CONSTRAINT "Appointment_end_offset" CHECK ("endOffsetMinutes" BETWEEN -840 AND 840);

ALTER TABLE "Appointment"
    ADD CONSTRAINT "Appointment_no_doctor_overlap"
    EXCLUDE USING gist (
        "hospitalId" WITH =,
        "doctorId" WITH =,
        tstzrange("startAt", "endAt", '[)') WITH &&
    )
    WHERE (
        "deletedAt" IS NULL
        AND "status" IN ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED')
    );

ALTER TABLE "Appointment"
    ADD CONSTRAINT "Appointment_no_patient_overlap"
    EXCLUDE USING gist (
        "hospitalId" WITH =,
        "patientId" WITH =,
        tstzrange("startAt", "endAt", '[)') WITH &&
    )
    WHERE (
        "deletedAt" IS NULL
        AND "status" IN ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED')
    );

ALTER TABLE "AppointmentReschedule"
    ADD CONSTRAINT "AppointmentReschedule_old_interval" CHECK ("oldStartAt" < "oldEndAt"),
    ADD CONSTRAINT "AppointmentReschedule_new_interval" CHECK ("newStartAt" < "newEndAt"),
    ADD CONSTRAINT "AppointmentReschedule_changed" CHECK (
        ("oldDoctorId", "oldDepartmentId", "oldStartAt", "oldEndAt")
        IS DISTINCT FROM
        ("newDoctorId", "newDepartmentId", "newStartAt", "newEndAt")
    );

ALTER TABLE "MedicalRecordEntry"
    ADD CONSTRAINT "MedicalRecordEntry_vital_sanity" CHECK (
        ("systolicMmHg" IS NULL OR "systolicMmHg" BETWEEN 40 AND 300)
        AND ("diastolicMmHg" IS NULL OR "diastolicMmHg" BETWEEN 20 AND 200)
        AND ("pulseBpm" IS NULL OR "pulseBpm" BETWEEN 20 AND 300)
        AND ("temperatureC" IS NULL OR "temperatureC" BETWEEN 25 AND 45)
        AND ("spo2Percent" IS NULL OR "spo2Percent" BETWEEN 0 AND 100)
        AND ("heightCm" IS NULL OR "heightCm" BETWEEN 20 AND 250)
        AND ("weightKg" IS NULL OR "weightKg" BETWEEN 0.1 AND 500)
        AND (
            "systolicMmHg" IS NULL OR "diastolicMmHg" IS NULL
            OR "systolicMmHg" > "diastolicMmHg"
        )
    ),
    ADD CONSTRAINT "MedicalRecordEntry_payload_shape" CHECK (
        (
            "entryType" = 'VITALS'
            AND "payloadCiphertext" IS NULL
            AND ("systolicMmHg" IS NOT NULL OR "diastolicMmHg" IS NOT NULL
                OR "pulseBpm" IS NOT NULL OR "temperatureC" IS NOT NULL
                OR "spo2Percent" IS NOT NULL OR "heightCm" IS NOT NULL OR "weightKg" IS NOT NULL)
        )
        OR (
            "entryType" <> 'VITALS'
            AND "payloadCiphertext" IS NOT NULL
            AND "systolicMmHg" IS NULL AND "diastolicMmHg" IS NULL
            AND "pulseBpm" IS NULL AND "temperatureC" IS NULL
            AND "spo2Percent" IS NULL AND "heightCm" IS NULL AND "weightKg" IS NULL
        )
    );

ALTER TABLE "MedicalRecordAmendment"
    ADD CONSTRAINT "MedicalRecordAmendment_sequence_positive" CHECK ("sequence" > 0),
    ADD CONSTRAINT "MedicalRecordAmendment_field_nonblank" CHECK (length(btrim("targetFieldPath")) > 0),
    ADD CONSTRAINT "MedicalRecordAmendment_ciphertext_nonempty" CHECK (
        octet_length("previousValueCiphertext") > 0
        AND octet_length("correctedValueCiphertext") > 0
        AND octet_length("reasonCiphertext") > 0
    );

ALTER TABLE "MedicalRecordAttachment"
    ADD CONSTRAINT "MedicalRecordAttachment_size" CHECK ("byteSize" BETWEEN 1 AND 20971520);

ALTER TABLE "PrescriptionItem"
    ADD CONSTRAINT "PrescriptionItem_duration_positive" CHECK ("durationDays" > 0),
    ADD CONSTRAINT "PrescriptionItem_quantity_positive" CHECK ("quantity" IS NULL OR "quantity" > 0);

ALTER TABLE "Medicine"
    ADD CONSTRAINT "Medicine_reorder_nonnegative" CHECK ("reorderLevel" >= 0);

ALTER TABLE "MedicineBatch"
    ADD CONSTRAINT "MedicineBatch_dates" CHECK ("manufacturedOn" <= "expiresOn"),
    ADD CONSTRAINT "MedicineBatch_quantities_nonnegative" CHECK (
        "quantityOnHand" >= 0 AND "quantityQuarantined" >= 0
    ),
    ADD CONSTRAINT "MedicineBatch_cost_nonnegative" CHECK ("unitCost" >= 0),
    ADD CONSTRAINT "MedicineBatch_mrp_positive" CHECK ("mrp" > 0),
    ADD CONSTRAINT "MedicineBatch_number_nonblank" CHECK (length(btrim("batchNumber")) > 0);

CREATE OR REPLACE FUNCTION "medcore_guard_batch_balance"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF (NEW."quantityOnHand" IS DISTINCT FROM OLD."quantityOnHand"
        OR NEW."quantityQuarantined" IS DISTINCT FROM OLD."quantityQuarantined")
       AND pg_trigger_depth() < 2 THEN
        RAISE EXCEPTION 'batch balances may only be changed by an InventoryMovement'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "MedicineBatch_balance_ledger_only"
    BEFORE UPDATE OF "quantityOnHand", "quantityQuarantined"
    ON "MedicineBatch"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_batch_balance"();

CREATE OR REPLACE FUNCTION "medcore_batch_starts_empty"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."quantityOnHand" <> 0 OR NEW."quantityQuarantined" <> 0 THEN
        RAISE EXCEPTION 'initial batch quantities must be established by RECEIPT movements'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "MedicineBatch_initial_balance"
    BEFORE INSERT ON "MedicineBatch"
    FOR EACH ROW EXECUTE FUNCTION "medcore_batch_starts_empty"();

CREATE OR REPLACE FUNCTION "medcore_apply_inventory_movement"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    batch_row record;
    actor_role "UserRole";
    actor_active boolean;
    local_today date;
    next_available numeric(12,3);
    next_quarantined numeric(12,3);
    client_ip inet;
BEGIN
    SELECT b."quantityOnHand", b."quantityQuarantined", b."expiresOn", h."timezone"
      INTO batch_row
      FROM "MedicineBatch" b
      JOIN "Hospital" h ON h."id" = b."hospitalId"
     WHERE b."hospitalId" = NEW."hospitalId" AND b."id" = NEW."batchId"
     FOR UPDATE OF b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'medicine batch not found' USING ERRCODE = '23503';
    END IF;

    local_today := (transaction_timestamp() AT TIME ZONE batch_row."timezone")::date;
    next_available := batch_row."quantityOnHand" + NEW."availableDelta";
    next_quarantined := batch_row."quantityQuarantined" + NEW."quarantinedDelta";
    IF next_available < 0 OR next_quarantined < 0 THEN
        RAISE EXCEPTION 'inventory movement would create a negative balance'
            USING ERRCODE = '23514';
    END IF;
    IF NEW."availableDelta" = 0 AND NEW."quarantinedDelta" = 0 THEN
        RAISE EXCEPTION 'zero-quantity inventory movement is not allowed'
            USING ERRCODE = '23514';
    END IF;
    IF NEW."availableDelta" > 0 AND batch_row."expiresOn" <= local_today THEN
        RAISE EXCEPTION 'expired stock cannot increase available quantity'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."actorUserId" IS NULL THEN
        IF NEW."movementType" <> 'QUARANTINE'
           OR NEW."reason" IS DISTINCT FROM 'AUTO_EXPIRED'
           OR NEW."idempotencyKey" IS DISTINCT FROM (
                'AUTO_EXPIRE:' || NEW."batchId"::text || ':' || batch_row."expiresOn"::text
           )
           OR batch_row."expiresOn" > local_today
           OR NEW."availableDelta" <> -batch_row."quantityOnHand"
           OR NEW."quarantinedDelta" <> batch_row."quantityOnHand" THEN
            RAISE EXCEPTION 'null actor is reserved for deterministic expired-stock quarantine'
                USING ERRCODE = '23514';
        END IF;
    ELSE
        SELECT "role", "isActive"
          INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."actorUserId";
        IF NOT FOUND OR NOT actor_active THEN
            RAISE EXCEPTION 'inventory actor must be an active same-hospital user'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    CASE NEW."movementType"
        WHEN 'RECEIPT' THEN
            IF NOT (
                (NEW."availableDelta" > 0 AND NEW."quarantinedDelta" = 0)
                OR (NEW."availableDelta" = 0 AND NEW."quarantinedDelta" > 0)
            ) THEN RAISE EXCEPTION 'RECEIPT must add to exactly one balance' USING ERRCODE = '23514'; END IF;
        WHEN 'DISPENSE' THEN
            IF NEW."availableDelta" >= 0 OR NEW."quarantinedDelta" <> 0
               OR batch_row."expiresOn" <= local_today THEN
                RAISE EXCEPTION 'DISPENSE requires negative available stock from an unexpired batch'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'QUARANTINE' THEN
            IF NEW."availableDelta" >= 0 OR NEW."quarantinedDelta" <= 0
               OR NEW."availableDelta" + NEW."quarantinedDelta" <> 0 THEN
                RAISE EXCEPTION 'QUARANTINE must transfer equal available units to quarantine'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'RELEASE_FROM_QUARANTINE' THEN
            IF NEW."availableDelta" <= 0 OR NEW."quarantinedDelta" >= 0
               OR NEW."availableDelta" + NEW."quarantinedDelta" <> 0
               OR batch_row."expiresOn" <= local_today
               OR length(btrim(coalesce(NEW."reason", ''))) = 0
               OR NEW."actorUserId" IS NULL OR actor_role <> 'PHARMACIST' THEN
                RAISE EXCEPTION 'release requires equal unexpired stock transfer, reason and Pharmacist'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'ADJUSTMENT' THEN
            IF NEW."quarantinedDelta" <> 0 OR NEW."availableDelta" = 0
               OR length(btrim(coalesce(NEW."reason", ''))) = 0
               OR NEW."actorUserId" IS NULL OR actor_role <> 'PHARMACIST'
               OR (NEW."availableDelta" > 0 AND (
                    batch_row."expiresOn" <= local_today OR batch_row."quantityQuarantined" <> 0
               )) THEN
                RAISE EXCEPTION 'ADJUSTMENT is limited to reasoned available-stock discrepancies by a Pharmacist'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'WRITE_OFF' THEN
            IF NEW."availableDelta" <> 0 OR NEW."quarantinedDelta" >= 0 THEN
                RAISE EXCEPTION 'WRITE_OFF must remove quarantined quantity only'
                    USING ERRCODE = '23514';
            END IF;
    END CASE;

    IF NEW."movementType" IN ('QUARANTINE', 'RELEASE_FROM_QUARANTINE')
       AND NEW."actorUserId" IS NOT NULL
       AND length(btrim(coalesce(NEW."reason", ''))) = 0 THEN
        RAISE EXCEPTION 'user-initiated quarantine and release require a reason'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."actorUserId" IS NOT NULL THEN
        client_ip := nullif(current_setting('app.client_ip', true), '')::inet;
        IF client_ip IS NULL THEN
            RAISE EXCEPTION 'app.client_ip must be set for user-initiated inventory movements'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    UPDATE "MedicineBatch"
       SET "quantityOnHand" = next_available,
           "quantityQuarantined" = next_quarantined,
           "updatedAt" = transaction_timestamp()
     WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."batchId";
    RETURN NEW;
END;
$$;

CREATE TRIGGER "InventoryMovement_apply"
    BEFORE INSERT ON "InventoryMovement"
    FOR EACH ROW EXECUTE FUNCTION "medcore_apply_inventory_movement"();

CREATE OR REPLACE FUNCTION "medcore_inventory_movement_audit"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO "AuditLog" (
        "id", "hospitalId", "actorUserId", "action", "targetType", "targetId",
        "ipAddress", "requestId", "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), NEW."hospitalId", NEW."actorUserId", 'CREATE',
        'InventoryMovement', NEW."id",
        nullif(current_setting('app.client_ip', true), '')::inet,
        nullif(current_setting('app.request_id', true), '')::uuid,
        NEW."occurredAt", transaction_timestamp()
    );
    RETURN NEW;
END;
$$;

CREATE TRIGGER "InventoryMovement_audit"
    AFTER INSERT ON "InventoryMovement"
    FOR EACH ROW EXECUTE FUNCTION "medcore_inventory_movement_audit"();

CREATE OR REPLACE FUNCTION "medcore_reject_immutable_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "InventoryMovement_immutable"
    BEFORE UPDATE OR DELETE ON "InventoryMovement"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
CREATE TRIGGER "MedicalRecordEntry_immutable"
    BEFORE UPDATE OR DELETE ON "MedicalRecordEntry"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
CREATE TRIGGER "MedicalRecordAmendment_immutable"
    BEFORE UPDATE OR DELETE ON "MedicalRecordAmendment"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
CREATE TRIGGER "AppointmentReschedule_immutable"
    BEFORE UPDATE OR DELETE ON "AppointmentReschedule"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
CREATE TRIGGER "AuditLog_immutable"
    BEFORE UPDATE OR DELETE ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();

ALTER TABLE "LabReferenceRange"
    ADD CONSTRAINT "LabReferenceRange_age_bounds" CHECK (
        ("minAgeDays" IS NULL OR "minAgeDays" >= 0)
        AND ("maxAgeDays" IS NULL OR "maxAgeDays" > coalesce("minAgeDays", 0))
    ),
    ADD CONSTRAINT "LabReferenceRange_value_bounds" CHECK (
        "lowerBound" IS NULL OR "upperBound" IS NULL OR "lowerBound" <= "upperBound"
    ),
    ADD CONSTRAINT "LabReferenceRange_effective_dates" CHECK (
        "effectiveTo" IS NULL OR "effectiveFrom" < "effectiveTo"
    ),
    ADD CONSTRAINT "LabReferenceRange_text_nonblank" CHECK (
        length(btrim("analyteCode")) > 0 AND length(btrim("unit")) > 0
    );

ALTER TABLE "LabReferenceRange"
    ADD CONSTRAINT "LabReferenceRange_no_overlap"
    EXCLUDE USING gist (
        "hospitalId" WITH =,
        "labTestId" WITH =,
        "analyteCode" WITH =,
        ((CASE "sexCategory"
            WHEN 'MALE' THEN 1
            WHEN 'FEMALE' THEN 2
            WHEN 'ANY' THEN 3
          END)::smallint) WITH =,
        int8range(coalesce("minAgeDays", 0)::bigint, "maxAgeDays"::bigint, '[)') WITH &&,
        daterange("effectiveFrom", "effectiveTo", '[)') WITH &&
    );

CREATE OR REPLACE FUNCTION "medcore_validate_lab_result_revision"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    latest_result record;
    order_test_status "LabTestStatus";
    uploader_role "UserRole";
    uploader_active boolean;
BEGIN
    PERFORM 1
      FROM "LabOrderTest"
     WHERE "hospitalId" = NEW."hospitalId"
       AND "id" = NEW."orderTestId"
       AND "labTestId" = NEW."labTestId"
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'LabOrderTest not found' USING ERRCODE = '23503';
    END IF;
    SELECT "status" INTO order_test_status
      FROM "LabOrderTest"
     WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."orderTestId";
    SELECT "role", "isActive" INTO uploader_role, uploader_active
      FROM "User"
     WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."uploadedByUserId";
    IF NOT FOUND OR NOT uploader_active OR uploader_role <> 'LAB_TECHNICIAN' THEN
        RAISE EXCEPTION 'LabResult uploader must be an active Lab Technician'
            USING ERRCODE = '23514';
    END IF;

    SELECT "id", "revision", "status"
      INTO latest_result
      FROM "LabResult"
     WHERE "hospitalId" = NEW."hospitalId"
       AND "orderTestId" = NEW."orderTestId"
     ORDER BY "revision" DESC
     LIMIT 1;

    IF NEW."revision" = 1 THEN
        IF FOUND OR NEW."supersedesResultId" IS NOT NULL
           OR order_test_status <> 'PROCESSING' THEN
            RAISE EXCEPTION 'first LabResult revision requires no predecessor'
                USING ERRCODE = '23514';
        END IF;
    ELSE
        IF NOT FOUND
           OR latest_result."id" IS DISTINCT FROM NEW."supersedesResultId"
           OR NEW."revision" <> latest_result."revision" + 1
           OR latest_result."status" NOT IN ('APPROVED', 'REJECTED') THEN
            RAISE EXCEPTION 'LabResult predecessor is not the latest terminal revision'
                USING ERRCODE = '23514';
        END IF;
        IF length(coalesce(NEW."revisionReasonCiphertext", ''::bytea)) = 0 THEN
            RAISE EXCEPTION 'revision reason is required'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "LabResult_validate_revision"
    BEFORE INSERT ON "LabResult"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_lab_result_revision"();

CREATE OR REPLACE FUNCTION "medcore_guard_lab_result_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    reviewer_role "UserRole";
    reviewer_active boolean;
    reviewer_can_approve boolean;
BEGIN
    IF NEW."hospitalId" IS DISTINCT FROM OLD."hospitalId"
       OR NEW."orderTestId" IS DISTINCT FROM OLD."orderTestId"
       OR NEW."labTestId" IS DISTINCT FROM OLD."labTestId"
       OR NEW."revision" IS DISTINCT FROM OLD."revision"
       OR NEW."uploadedByUserId" IS DISTINCT FROM OLD."uploadedByUserId"
       OR NEW."supersedesResultId" IS DISTINCT FROM OLD."supersedesResultId"
       OR NEW."revisionReasonCiphertext" IS DISTINCT FROM OLD."revisionReasonCiphertext" THEN
        RAISE EXCEPTION 'LabResult revision identity and predecessor are immutable'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."status" IS DISTINCT FROM OLD."status" THEN
        IF NOT (
            (OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED')
            OR (OLD."status" = 'SUBMITTED' AND NEW."status" IN ('APPROVED', 'REJECTED'))
        ) THEN
            RAISE EXCEPTION 'invalid LabResult status transition'
                USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."status" <> 'DRAFT'
       AND (NEW."reviewedByUserId" IS DISTINCT FROM OLD."reviewedByUserId"
            OR NEW."submittedAt" IS DISTINCT FROM OLD."submittedAt"
            OR NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt"
            OR NEW."reviewerReasonCiphertext" IS DISTINCT FROM OLD."reviewerReasonCiphertext") THEN
        RAISE EXCEPTION 'submitted LabResult review data is immutable'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."status" = 'SUBMITTED' AND NEW."submittedAt" IS NULL THEN
        RAISE EXCEPTION 'submission requires submittedAt' USING ERRCODE = '23514';
    END IF;
    IF NEW."status" IN ('APPROVED', 'REJECTED') THEN
        SELECT "role", "isActive", "canApproveLabReports"
          INTO reviewer_role, reviewer_active, reviewer_can_approve
          FROM "User"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."reviewedByUserId";
        IF NOT FOUND OR NOT reviewer_active OR reviewer_role <> 'LAB_TECHNICIAN'
           OR NOT reviewer_can_approve
           OR NEW."reviewedByUserId" = NEW."uploadedByUserId" THEN
            RAISE EXCEPTION 'review requires a different selected Lab Technician'
                USING ERRCODE = '23514';
        END IF;
        IF NEW."status" = 'APPROVED' AND NEW."approvedAt" IS NULL THEN
            RAISE EXCEPTION 'approval requires approvedAt' USING ERRCODE = '23514';
        END IF;
        IF NEW."status" = 'REJECTED'
           AND length(coalesce(NEW."reviewerReasonCiphertext", ''::bytea)) = 0 THEN
            RAISE EXCEPTION 'rejection requires an encrypted reason'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "LabResult_status_guard"
    BEFORE UPDATE ON "LabResult"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_lab_result_update"();

ALTER TABLE "LabResult"
    ADD CONSTRAINT "LabResult_revision_positive" CHECK ("revision" > 0),
    ADD CONSTRAINT "LabResult_revision_parent" CHECK (
        ("revision" = 1 AND "supersedesResultId" IS NULL)
        OR ("revision" > 1 AND "supersedesResultId" IS NOT NULL)
    ),
    ADD CONSTRAINT "LabResult_review_state" CHECK (
        ("status" <> 'APPROVED' OR ("reviewedByUserId" IS NOT NULL AND "approvedAt" IS NOT NULL))
        AND ("status" <> 'REJECTED' OR "reviewedByUserId" IS NOT NULL)
    ),
    ADD CONSTRAINT "LabResult_reason_key_version" CHECK (
        ("revisionReasonCiphertext" IS NULL AND "reviewerReasonCiphertext" IS NULL)
        OR ("encryptionKeyVersion" IS NOT NULL AND "encryptionKeyVersion" > 0)
    );

ALTER TABLE "LabResultObservation"
    ADD CONSTRAINT "LabResultObservation_one_value" CHECK (
        ("valueNumeric" IS NOT NULL AND "valueText" IS NULL)
        OR ("valueNumeric" IS NULL AND "valueText" IS NOT NULL)
    ),
    ADD CONSTRAINT "LabResultObservation_text_nonblank" CHECK (
        "valueText" IS NULL OR length(btrim("valueText")) > 0
    );

ALTER TABLE "LabReportAttachment"
    ADD CONSTRAINT "LabReportAttachment_size" CHECK ("byteSize" > 0),
    ADD CONSTRAINT "LabReportAttachment_hash" CHECK ("sha256Hex" ~ '^[0-9a-fA-F]{64}$');

ALTER TABLE "LabOrder"
    ADD CONSTRAINT "LabOrder_collection_actor_pair" CHECK (
        ("sampleCollectedAt" IS NULL) = ("sampleCollectedByUserId" IS NULL)
    ),
    ADD CONSTRAINT "LabOrder_processing_actor_pair" CHECK (
        ("processingStartedAt" IS NULL) = ("processingStartedByUserId" IS NULL)
    ),
    ADD CONSTRAINT "LabOrder_processing_after_collection" CHECK (
        "processingStartedAt" IS NULL OR "sampleCollectedAt" IS NOT NULL
    );

ALTER TABLE "LabOrderTest"
    ADD CONSTRAINT "LabOrderTest_line_positive" CHECK ("lineNumber" > 0);

ALTER TABLE "Invoice"
    ADD CONSTRAINT "Invoice_nonnegative_amounts" CHECK (
        "subtotal" >= 0 AND "totalAmount" >= 0 AND "subtotal" = "totalAmount"
    ),
    ADD CONSTRAINT "Invoice_currency_format" CHECK ("currencyCode" ~ '^[A-Z]{3}$');

ALTER TABLE "InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_quantity_positive" CHECK ("quantity" > 0),
    ADD CONSTRAINT "InvoiceItem_unit_price_nonnegative" CHECK ("unitPrice" >= 0),
    ADD CONSTRAINT "InvoiceItem_line_total" CHECK ("lineTotal" = round("quantity" * "unitPrice", 2)),
    ADD CONSTRAINT "InvoiceItem_source_category" CHECK (
        ("category" = 'LAB' AND "labOrderTestId" IS NOT NULL AND "prescriptionItemId" IS NULL)
        OR ("category" = 'PHARMACY' AND "prescriptionItemId" IS NOT NULL AND "labOrderTestId" IS NULL)
        OR ("category" IN ('CONSULTATION', 'ROOM')
            AND "labOrderTestId" IS NULL AND "prescriptionItemId" IS NULL)
    );

CREATE OR REPLACE FUNCTION "medcore_guard_invoice_item"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    invoice_status "InvoiceStatus";
    invoice_id uuid;
    hospital_id uuid;
BEGIN
    invoice_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
    hospital_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."hospitalId" ELSE NEW."hospitalId" END;
    SELECT "status" INTO invoice_status
      FROM "Invoice"
     WHERE "hospitalId" = hospital_id AND "id" = invoice_id
     FOR UPDATE;
    IF NOT FOUND OR invoice_status <> 'DRAFT' THEN
        RAISE EXCEPTION 'invoice items can only change while the invoice is DRAFT'
            USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "InvoiceItem_draft_only"
    BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceItem"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_invoice_item"();

CREATE OR REPLACE FUNCTION "medcore_guard_invoice"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    item_sum numeric(12,2);
BEGIN
    IF TG_OP = 'UPDATE' AND OLD."status" <> 'DRAFT' AND (
        NEW."subtotal" IS DISTINCT FROM OLD."subtotal"
        OR NEW."totalAmount" IS DISTINCT FROM OLD."totalAmount"
        OR NEW."currencyCode" IS DISTINCT FROM OLD."currencyCode"
    ) THEN
        RAISE EXCEPTION 'finalized invoice totals and currency are immutable'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."status" IN ('FINALIZED', 'PAID') THEN
        SELECT coalesce(sum("lineTotal"), 0)::numeric(12,2)
          INTO item_sum
          FROM "InvoiceItem"
         WHERE "hospitalId" = NEW."hospitalId" AND "invoiceId" = NEW."id";
        IF item_sum <> NEW."totalAmount" OR NEW."subtotal" <> NEW."totalAmount" THEN
            RAISE EXCEPTION 'invoice totals must equal the finalized item sum'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD."status" = 'PAID' AND NEW."status" <> 'PAID' THEN
        RAISE EXCEPTION 'PAID invoices are terminal' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD."status" IS DISTINCT FROM NEW."status"
       AND NOT (
           (OLD."status" = 'DRAFT' AND NEW."status" = 'FINALIZED')
           OR (OLD."status" = 'FINALIZED' AND NEW."status" = 'PAID')
       ) THEN
        RAISE EXCEPTION 'invalid Invoice status transition' USING ERRCODE = '23514';
    END IF;
    IF NEW."status" = 'PAID' AND NOT EXISTS (
        SELECT 1 FROM "PaymentAttempt" p
         WHERE p."hospitalId" = NEW."hospitalId"
           AND p."invoiceId" = NEW."id"
           AND p."status" = 'SUCCEEDED'
           AND p."verifiedAt" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'invoice may be PAID only with a verified successful attempt'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Invoice_consistency"
    BEFORE INSERT OR UPDATE ON "Invoice"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_invoice"();

CREATE OR REPLACE FUNCTION "medcore_guard_payment_attempt"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    invoice_status "InvoiceStatus";
BEGIN
    SELECT "status" INTO invoice_status
      FROM "Invoice"
     WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."invoiceId"
     FOR UPDATE;
    IF NOT FOUND OR invoice_status NOT IN ('FINALIZED', 'PAID') THEN
        RAISE EXCEPTION 'payment attempts require a finalized invoice'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW."hospitalId" IS DISTINCT FROM OLD."hospitalId"
           OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId"
           OR NEW."method" IS DISTINCT FROM OLD."method"
           OR NEW."amount" IS DISTINCT FROM OLD."amount"
           OR NEW."currencyCode" IS DISTINCT FROM OLD."currencyCode"
           OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey" THEN
            RAISE EXCEPTION 'payment attempt identity and settlement amount are immutable'
                USING ERRCODE = '23514';
        END IF;
        IF OLD."status" <> 'INITIATED' THEN
            RAISE EXCEPTION 'terminal payment attempts cannot be changed'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'SUCCEEDED' AND NEW."verifiedAt" IS NULL THEN
        RAISE EXCEPTION 'successful payment requires verifiedAt'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentAttempt_guard"
    BEFORE INSERT OR UPDATE ON "PaymentAttempt"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_payment_attempt"();

CREATE OR REPLACE FUNCTION "medcore_set_invoice_paid"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."status" = 'SUCCEEDED' THEN
        UPDATE "Invoice"
           SET "status" = 'PAID',
               "paidAt" = coalesce("paidAt", NEW."verifiedAt"),
               "updatedAt" = transaction_timestamp()
         WHERE "hospitalId" = NEW."hospitalId"
           AND "id" = NEW."invoiceId"
           AND "status" = 'FINALIZED';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentAttempt_set_invoice_paid"
    AFTER INSERT OR UPDATE OF "status" ON "PaymentAttempt"
    FOR EACH ROW EXECUTE FUNCTION "medcore_set_invoice_paid"();

ALTER TABLE "PaymentAttempt"
    ADD CONSTRAINT "PaymentAttempt_amount_nonnegative" CHECK ("amount" >= 0),
    ADD CONSTRAINT "PaymentAttempt_currency_format" CHECK ("currencyCode" ~ '^[A-Z]{3}$');

ALTER TABLE "PaymentWebhookReceipt"
    ADD CONSTRAINT "PaymentWebhookReceipt_not_cash" CHECK ("provider" <> 'CASH'),
    ADD CONSTRAINT "PaymentWebhookReceipt_signature_before_processing" CHECK (
        "processedAt" IS NULL OR "signatureVerified"
    ),
    ADD CONSTRAINT "PaymentWebhookReceipt_hash" CHECK ("rawBodySha256" ~ '^[0-9a-fA-F]{64}$');

ALTER TABLE "Notification"
    ADD CONSTRAINT "Notification_event_source" CHECK (
        (
            "eventType" IN ('APPOINTMENT_CONFIRMED', 'APPOINTMENT_REMINDER_24H',
                'APPOINTMENT_REMINDER_1H', 'EMERGENCY_APPOINTMENT')
            AND "appointmentId" IS NOT NULL
            AND "labResultId" IS NULL AND "prescriptionId" IS NULL AND "invoiceId" IS NULL
            AND "paymentAttemptId" IS NULL AND "medicineBatchId" IS NULL
        )
        OR (
            "eventType" = 'LAB_RESULT_APPROVED'
            AND "labResultId" IS NOT NULL
            AND "appointmentId" IS NULL AND "prescriptionId" IS NULL AND "invoiceId" IS NULL
            AND "paymentAttemptId" IS NULL AND "medicineBatchId" IS NULL
        )
        OR (
            "eventType" = 'PRESCRIPTION_READY'
            AND "prescriptionId" IS NOT NULL
            AND "appointmentId" IS NULL AND "labResultId" IS NULL AND "invoiceId" IS NULL
            AND "paymentAttemptId" IS NULL AND "medicineBatchId" IS NULL
        )
        OR (
            "eventType" = 'INVOICE_GENERATED'
            AND "invoiceId" IS NOT NULL
            AND "appointmentId" IS NULL AND "labResultId" IS NULL AND "prescriptionId" IS NULL
            AND "paymentAttemptId" IS NULL AND "medicineBatchId" IS NULL
        )
        OR (
            "eventType" = 'PAYMENT_RECEIVED'
            AND "paymentAttemptId" IS NOT NULL
            AND "appointmentId" IS NULL AND "labResultId" IS NULL AND "prescriptionId" IS NULL
            AND "invoiceId" IS NULL AND "medicineBatchId" IS NULL
        )
        OR (
            "eventType" = 'LOW_STOCK'
            AND "medicineBatchId" IS NOT NULL
            AND "appointmentId" IS NULL AND "labResultId" IS NULL AND "prescriptionId" IS NULL
            AND "invoiceId" IS NULL AND "paymentAttemptId" IS NULL
        )
    );

ALTER TABLE "NotificationDelivery"
    ADD CONSTRAINT "NotificationDelivery_attempt_count" CHECK ("attemptCount" >= 0),
    ADD CONSTRAINT "NotificationDelivery_status_timestamps" CHECK (
        ("status" = 'SENT' AND "sentAt" IS NOT NULL)
        OR ("status" <> 'SENT' AND "sentAt" IS NULL)
    ),
    ADD CONSTRAINT "NotificationDelivery_failed_timestamp" CHECK (
        "status" <> 'FAILED' OR "failedAt" IS NOT NULL
    );

CREATE OR REPLACE FUNCTION "medcore_guard_notification_delivery"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'QUEUED' OR NEW."attemptCount" <> 0
           OR NEW."sentAt" IS NOT NULL OR NEW."failedAt" IS NOT NULL
           OR NEW."sanitizedErrorCode" IS NOT NULL THEN
            RAISE EXCEPTION 'delivery must start QUEUED with zero attempts'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."hospitalId" IS DISTINCT FROM OLD."hospitalId"
       OR NEW."notificationId" IS DISTINCT FROM OLD."notificationId"
       OR NEW."channel" IS DISTINCT FROM OLD."channel"
       OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" THEN
        RAISE EXCEPTION 'delivery identity and expiry are immutable'
            USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'SENT' THEN
        RAISE EXCEPTION 'SENT delivery is terminal' USING ERRCODE = '23514';
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'QUEUED'
       AND NEW."attemptCount" = OLD."attemptCount" + 1
       AND NEW."failedAt" IS NOT DISTINCT FROM OLD."failedAt"
       AND NEW."sanitizedErrorCode" IS NOT DISTINCT FROM OLD."sanitizedErrorCode"
       AND NEW."queuedAt" IS NOT DISTINCT FROM OLD."queuedAt"
       AND NEW."sentAt" IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'QUEUED'
       AND NEW."attemptCount" = OLD."attemptCount"
       AND OLD."attemptCount" > 0
       AND NEW."queuedAt" > OLD."queuedAt"
       AND NEW."failedAt" IS NOT NULL
       AND length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) > 0
       AND NEW."sentAt" IS NULL
       AND NEW."expiresAt" > transaction_timestamp() THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'SENT' THEN
        IF OLD."attemptCount" = 0 OR NEW."attemptCount" <> OLD."attemptCount" THEN
            RAISE EXCEPTION 'attemptCount must increment before provider dispatch'
                USING ERRCODE = '23514';
        END IF;
        IF NEW."sentAt" IS NULL
           OR NEW."failedAt" IS DISTINCT FROM OLD."failedAt"
           OR NEW."sanitizedErrorCode" IS DISTINCT FROM OLD."sanitizedErrorCode"
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'successful delivery requires sentAt and preserves failure summary'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'FAILED' THEN
        IF OLD."attemptCount" = 0 OR NEW."attemptCount" <> OLD."attemptCount"
           OR NEW."sentAt" IS NOT NULL OR NEW."failedAt" IS NULL
           OR length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) = 0
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'permanent failure requires a reason and preserves attempt count'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'invalid NotificationDelivery transition'
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "NotificationDelivery_transition_guard"
    BEFORE INSERT OR UPDATE ON "NotificationDelivery"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_notification_delivery"();

CREATE OR REPLACE FUNCTION "medcore_encrypt_clinical"(payload text, key_material text)
RETURNS bytea
LANGUAGE sql
STRICT
AS $$
    SELECT pgp_sym_encrypt(payload, key_material, 'cipher-algo=aes256,compress-algo=0')
$$;

CREATE OR REPLACE FUNCTION "medcore_decrypt_clinical"(ciphertext bytea, key_material text)
RETURNS text
LANGUAGE sql
STRICT
AS $$
    SELECT pgp_sym_decrypt(ciphertext, key_material)
$$;

CREATE OR REPLACE FUNCTION "medcore_validate_hospital_timezone"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW."timezone") THEN
        RAISE EXCEPTION 'timezone must be a recognized IANA timezone'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Hospital_timezone_valid"
    BEFORE INSERT OR UPDATE OF "timezone" ON "Hospital"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_hospital_timezone"();

CREATE OR REPLACE FUNCTION "medcore_lock_appointment_scope"(
    p_hospital_id uuid,
    p_doctor_ids uuid[],
    p_patient_id uuid,
    p_appointment_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    doctor_id uuid;
BEGIN
    IF p_doctor_ids IS NULL OR cardinality(p_doctor_ids) = 0 OR p_patient_id IS NULL THEN
        RAISE EXCEPTION 'appointment lock requires at least one Doctor and one Patient'
            USING ERRCODE = '22023';
    END IF;

    FOR doctor_id IN
        SELECT DISTINCT unnest(p_doctor_ids) AS id
         ORDER BY id
    LOOP
        PERFORM 1
          FROM "Doctor"
         WHERE "hospitalId" = p_hospital_id AND "id" = doctor_id
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'appointment Doctor not found in hospital'
                USING ERRCODE = '23503';
        END IF;
    END LOOP;

    PERFORM 1
      FROM "Patient"
     WHERE "hospitalId" = p_hospital_id AND "id" = p_patient_id
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'appointment Patient not found in hospital'
            USING ERRCODE = '23503';
    END IF;

    IF p_appointment_id IS NOT NULL THEN
        PERFORM 1
          FROM "Appointment"
         WHERE "hospitalId" = p_hospital_id AND "id" = p_appointment_id
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Appointment not found in hospital'
                USING ERRCODE = '23503';
        END IF;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION "medcore_quarantine_expired_batch"(
    p_hospital_id uuid,
    p_batch_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
    batch_row record;
    local_today date;
    movement_key text;
BEGIN
    SELECT b."quantityOnHand", b."expiresOn", h."timezone"
      INTO batch_row
      FROM "MedicineBatch" b
      JOIN "Hospital" h ON h."id" = b."hospitalId"
     WHERE b."hospitalId" = p_hospital_id AND b."id" = p_batch_id
     FOR UPDATE OF b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'medicine batch not found' USING ERRCODE = '23503';
    END IF;

    local_today := (transaction_timestamp() AT TIME ZONE batch_row."timezone")::date;
    IF batch_row."expiresOn" > local_today OR batch_row."quantityOnHand" <= 0 THEN
        RETURN false;
    END IF;

    movement_key := 'AUTO_EXPIRE:' || p_batch_id::text || ':' || batch_row."expiresOn"::text;
    IF EXISTS (
        SELECT 1 FROM "InventoryMovement"
         WHERE "hospitalId" = p_hospital_id AND "idempotencyKey" = movement_key
    ) THEN
        RETURN false;
    END IF;

    INSERT INTO "InventoryMovement" (
        "id", "hospitalId", "batchId", "actorUserId", "movementType",
        "availableDelta", "quarantinedDelta", "reason", "idempotencyKey",
        "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), p_hospital_id, p_batch_id, NULL, 'QUARANTINE',
        -batch_row."quantityOnHand", batch_row."quantityOnHand", 'AUTO_EXPIRED',
        movement_key, transaction_timestamp(), transaction_timestamp()
    );
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION "medcore_validate_notification_source"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    source_status text;
    source_start timestamptz;
    source_emergency boolean;
    source_signed timestamptz;
    source_reorder numeric;
    source_available numeric;
BEGIN
    CASE NEW."eventType"
        WHEN 'APPOINTMENT_CONFIRMED' THEN
            SELECT "status"::text INTO source_status FROM "Appointment"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."appointmentId"
             FOR KEY SHARE;
            IF source_status IS DISTINCT FROM 'CONFIRMED' THEN
                RAISE EXCEPTION 'appointment-confirmed notification requires CONFIRMED appointment'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H' THEN
            SELECT "status"::text, "startAt" INTO source_status, source_start FROM "Appointment"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."appointmentId"
             FOR KEY SHARE;
            IF source_status IS DISTINCT FROM 'CONFIRMED' OR source_start <= transaction_timestamp() THEN
                RAISE EXCEPTION 'appointment reminder requires a future CONFIRMED appointment'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'EMERGENCY_APPOINTMENT' THEN
            SELECT "isEmergency" INTO source_emergency FROM "Appointment"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."appointmentId"
             FOR KEY SHARE;
            IF source_emergency IS DISTINCT FROM true THEN
                RAISE EXCEPTION 'emergency notification requires an emergency Appointment'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'LAB_RESULT_APPROVED' THEN
            SELECT r."status"::text INTO source_status
              FROM "LabResult" r
             WHERE r."hospitalId" = NEW."hospitalId"
               AND r."id" = NEW."labResultId"
               AND r."status" = 'APPROVED'
               AND NOT EXISTS (
                   SELECT 1 FROM "LabResult" successor
                    WHERE successor."hospitalId" = r."hospitalId"
                      AND successor."supersedesResultId" = r."id"
               )
             FOR KEY SHARE OF r;
            IF source_status IS DISTINCT FROM 'APPROVED' THEN
                RAISE EXCEPTION 'lab notification requires the latest APPROVED revision'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'PRESCRIPTION_READY' THEN
            SELECT "signedAt" INTO source_signed FROM "Prescription"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."prescriptionId"
             FOR KEY SHARE;
            IF source_signed IS NULL THEN
                RAISE EXCEPTION 'prescription notification requires a signed Prescription'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'INVOICE_GENERATED' THEN
            SELECT "status"::text INTO source_status FROM "Invoice"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."invoiceId"
             FOR KEY SHARE;
            IF source_status NOT IN ('FINALIZED', 'PAID') THEN
                RAISE EXCEPTION 'invoice notification requires a finalized Invoice'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'PAYMENT_RECEIVED' THEN
            SELECT "status"::text INTO source_status FROM "PaymentAttempt"
             WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."paymentAttemptId"
             FOR KEY SHARE;
            IF source_status IS DISTINCT FROM 'SUCCEEDED' THEN
                RAISE EXCEPTION 'payment notification requires a SUCCEEDED attempt'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'LOW_STOCK' THEN
            SELECT m."reorderLevel",
                   coalesce((
                       SELECT sum(b."quantityOnHand")
                         FROM "MedicineBatch" b
                        WHERE b."hospitalId" = m."hospitalId"
                          AND b."medicineId" = m."id"
                          AND b."expiresOn" > (transaction_timestamp() AT TIME ZONE h."timezone")::date
                   ), 0)
              INTO source_reorder, source_available
              FROM "MedicineBatch" target
              JOIN "Medicine" m ON m."hospitalId" = target."hospitalId"
                               AND m."id" = target."medicineId"
              JOIN "Hospital" h ON h."id" = target."hospitalId"
             WHERE target."hospitalId" = NEW."hospitalId" AND target."id" = NEW."medicineBatchId"
             FOR KEY SHARE OF target;
            IF source_reorder IS NULL OR source_available > source_reorder THEN
                RAISE EXCEPTION 'low-stock notification requires stock at or below reorder level'
                    USING ERRCODE = '23514';
            END IF;
    END CASE;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Notification_source_state"
    BEFORE INSERT ON "Notification"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_notification_source"();

CREATE OR REPLACE FUNCTION "medcore_guard_lab_order_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    active_tests integer;
    approved_tests integer;
    submitted_tests integer;
    processing_actor uuid;
    actor_role "UserRole";
    actor_active boolean;
BEGIN
    IF TG_OP = 'INSERT' AND NEW."status" <> 'ORDERED' THEN
        RAISE EXCEPTION 'new LabOrder must begin in ORDERED'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD."sampleCollectedAt" IS NOT NULL AND (
            NEW."sampleCollectedAt" IS DISTINCT FROM OLD."sampleCollectedAt"
            OR NEW."sampleCollectedByUserId" IS DISTINCT FROM OLD."sampleCollectedByUserId"
        ) THEN
            RAISE EXCEPTION 'sample collection facts are immutable once recorded'
                USING ERRCODE = '23514';
        END IF;
        IF OLD."processingStartedAt" IS NOT NULL AND (
            NEW."processingStartedAt" IS DISTINCT FROM OLD."processingStartedAt"
            OR NEW."processingStartedByUserId" IS DISTINCT FROM OLD."processingStartedByUserId"
        ) THEN
            RAISE EXCEPTION 'processing start facts are immutable once recorded'
                USING ERRCODE = '23514';
        END IF;
        IF OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
            (OLD."status" = 'ORDERED' AND NEW."status" IN ('SAMPLE_COLLECTED', 'CANCELLED'))
            OR (OLD."status" = 'SAMPLE_COLLECTED' AND NEW."status" = 'PROCESSING')
            OR (OLD."status" = 'PROCESSING' AND NEW."status" = 'RESULTS_UPLOADED')
            OR (OLD."status" = 'RESULTS_UPLOADED' AND NEW."status" IN ('PROCESSING', 'APPROVED'))
            OR (OLD."status" = 'APPROVED' AND NEW."status" = 'PROCESSING')
        ) THEN
            RAISE EXCEPTION 'invalid LabOrder status transition'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'SAMPLE_COLLECTED' THEN
        IF NEW."sampleCollectedAt" IS NULL OR NEW."sampleCollectedByUserId" IS NULL THEN
            RAISE EXCEPTION 'sample collection requires actor and timestamp'
                USING ERRCODE = '23514';
        END IF;
        SELECT "role", "isActive" INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."sampleCollectedByUserId";
        IF NOT FOUND OR NOT actor_active OR actor_role NOT IN ('RECEPTIONIST', 'LAB_TECHNICIAN') THEN
            RAISE EXCEPTION 'sample collection requires an active Receptionist or Lab Technician'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'PROCESSING' THEN
        IF NEW."sampleCollectedAt" IS NULL
           OR NEW."processingStartedAt" IS NULL
           OR NEW."processingStartedByUserId" IS NULL THEN
            RAISE EXCEPTION 'processing requires collection and processing actor/time'
                USING ERRCODE = '23514';
        END IF;
        SELECT "role", "isActive" INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."processingStartedByUserId";
        IF NOT FOUND OR NOT actor_active OR actor_role <> 'LAB_TECHNICIAN' THEN
            RAISE EXCEPTION 'processing requires an active Lab Technician'
                USING ERRCODE = '23514';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM "LabOrderTest" t
             WHERE t."hospitalId" = NEW."hospitalId"
               AND t."labOrderId" = NEW."id"
               AND t."status" = 'PROCESSING'
        ) THEN
            RAISE EXCEPTION 'LabOrder processing requires an active test to enter PROCESSING'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'CANCELLED' AND (
        NEW."sampleCollectedAt" IS NOT NULL
        OR EXISTS (
            SELECT 1
              FROM "LabOrderTest" t
              JOIN "LabResult" r
                ON r."hospitalId" = t."hospitalId" AND r."orderTestId" = t."id"
             WHERE t."hospitalId" = NEW."hospitalId" AND t."labOrderId" = NEW."id"
        )
    ) THEN
        RAISE EXCEPTION 'LabOrder cannot be cancelled after collection or test creation'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."status" = 'APPROVED' THEN
        SELECT count(*),
               count(*) FILTER (WHERE latest."status" = 'APPROVED')
          INTO active_tests, approved_tests
          FROM "LabOrderTest" t
          LEFT JOIN LATERAL (
              SELECT r."status"
                FROM "LabResult" r
               WHERE r."hospitalId" = t."hospitalId" AND r."orderTestId" = t."id"
               ORDER BY r."revision" DESC
               LIMIT 1
          ) latest ON true
         WHERE t."hospitalId" = NEW."hospitalId"
           AND t."labOrderId" = NEW."id"
           AND t."status" <> 'CANCELLED';
        IF active_tests = 0 OR approved_tests <> active_tests THEN
            RAISE EXCEPTION 'LabOrder approval requires every active test latest revision to be approved'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'RESULTS_UPLOADED' THEN
        SELECT count(*),
               count(*) FILTER (WHERE latest."status" IN ('SUBMITTED', 'APPROVED', 'REJECTED'))
          INTO active_tests, submitted_tests
          FROM "LabOrderTest" t
          LEFT JOIN LATERAL (
              SELECT r."status"
                FROM "LabResult" r
               WHERE r."hospitalId" = t."hospitalId" AND r."orderTestId" = t."id"
               ORDER BY r."revision" DESC
               LIMIT 1
          ) latest ON true
         WHERE t."hospitalId" = NEW."hospitalId"
           AND t."labOrderId" = NEW."id"
           AND t."status" <> 'CANCELLED';
        IF active_tests = 0 OR submitted_tests <> active_tests THEN
            RAISE EXCEPTION 'LabOrder results require a latest result for every active test'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "LabOrder_transition_guard"
    BEFORE INSERT OR UPDATE ON "LabOrder"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_lab_order_update"();

CREATE OR REPLACE FUNCTION "medcore_recompute_lab_order"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target_hospital_id uuid;
    target_order_id uuid;
    order_row record;
    active_tests integer;
    approved_tests integer;
    uploaded_tests integer;
    work_started boolean;
    desired_status "LabOrderStatus";
    actor_role "UserRole";
    actor_active boolean;
BEGIN
    target_hospital_id := NEW."hospitalId";
    IF TG_TABLE_NAME = 'LabOrder' THEN
        target_order_id := NEW."id";
    ELSIF TG_TABLE_NAME = 'LabOrderTest' THEN
        target_order_id := NEW."labOrderId";
    ELSE
        SELECT t."labOrderId" INTO target_order_id
          FROM "LabOrderTest" t
         WHERE t."hospitalId" = target_hospital_id
           AND t."id" = NEW."orderTestId";
    END IF;

    SELECT "status", "sampleCollectedAt"
      INTO order_row
      FROM "LabOrder"
     WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row."status" = 'CANCELLED' OR order_row."sampleCollectedAt" IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'LabOrderTest'
       AND TG_OP = 'UPDATE'
       AND OLD."status" = 'PENDING'
       AND NEW."status" = 'PROCESSING' THEN
        IF current_setting('app.actor_user_id', true) IS NULL THEN
            RAISE EXCEPTION 'LabTest processing requires app.actor_user_id'
                USING ERRCODE = '23514';
        END IF;
        SELECT "role", "isActive"
          INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = target_hospital_id
           AND "id" = current_setting('app.actor_user_id', true)::uuid;
        IF NOT FOUND OR NOT actor_active OR actor_role <> 'LAB_TECHNICIAN' THEN
            RAISE EXCEPTION 'only an active Lab Technician can start processing'
                USING ERRCODE = '23514';
        END IF;
        UPDATE "LabOrder"
           SET "processingStartedAt" = coalesce("processingStartedAt", transaction_timestamp()),
               "processingStartedByUserId" = coalesce(
                   "processingStartedByUserId",
                   current_setting('app.actor_user_id', true)::uuid
               ),
               "status" = 'PROCESSING',
               "updatedAt" = transaction_timestamp()
         WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id;
    END IF;

    SELECT count(*),
           count(*) FILTER (WHERE latest."status" = 'APPROVED'),
           count(*) FILTER (WHERE latest."status" IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
           bool_or(t."status" = 'PROCESSING' OR latest."status" IS NOT NULL)
      INTO active_tests, approved_tests, uploaded_tests, work_started
      FROM "LabOrderTest" t
      LEFT JOIN LATERAL (
          SELECT r."status"
            FROM "LabResult" r
           WHERE r."hospitalId" = t."hospitalId" AND r."orderTestId" = t."id"
           ORDER BY r."revision" DESC
           LIMIT 1
      ) latest ON true
     WHERE t."hospitalId" = target_hospital_id
       AND t."labOrderId" = target_order_id
       AND t."status" <> 'CANCELLED';

    IF active_tests = 0 THEN
        RETURN NEW;
    ELSIF approved_tests = active_tests THEN
        desired_status := 'APPROVED';
    ELSIF uploaded_tests = active_tests THEN
        desired_status := 'RESULTS_UPLOADED';
    ELSIF coalesce(work_started, false) THEN
        desired_status := 'PROCESSING';
    ELSE
        desired_status := 'SAMPLE_COLLECTED';
    END IF;

    IF order_row."status" IS DISTINCT FROM desired_status THEN
        UPDATE "LabOrder"
           SET "status" = desired_status,
               "updatedAt" = transaction_timestamp()
         WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "LabOrderTest_recompute_order"
    AFTER INSERT OR UPDATE OF "status" ON "LabOrderTest"
    FOR EACH ROW EXECUTE FUNCTION "medcore_recompute_lab_order"();
CREATE TRIGGER "LabResult_recompute_order"
    AFTER INSERT OR UPDATE OF "status" ON "LabResult"
    FOR EACH ROW EXECUTE FUNCTION "medcore_recompute_lab_order"();
CREATE TRIGGER "LabOrder_recompute_after_collection"
    AFTER UPDATE OF "sampleCollectedAt" ON "LabOrder"
    FOR EACH ROW EXECUTE FUNCTION "medcore_recompute_lab_order"();

CREATE OR REPLACE FUNCTION "medcore_audit_row_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    row_data jsonb;
    tenant_id uuid;
    target_id uuid;
    actor_id uuid;
    client_ip inet;
BEGIN
    row_data := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    tenant_id := coalesce(nullif(row_data ->> 'hospitalId', '')::uuid,
                          nullif(row_data ->> 'id', '')::uuid);

    IF row_data ? 'id' THEN
        target_id := (row_data ->> 'id')::uuid;
    ELSIF TG_TABLE_NAME = 'DoctorDepartment' THEN
        target_id := md5(concat_ws(
            ':', row_data ->> 'hospitalId', row_data ->> 'doctorId', row_data ->> 'departmentId'
        ))::uuid;
    ELSIF TG_TABLE_NAME = 'NotificationPreference' THEN
        target_id := md5(concat_ws(
            ':', row_data ->> 'hospitalId', row_data ->> 'userId', row_data ->> 'channel'
        ))::uuid;
    ELSE
        RAISE EXCEPTION 'audit target key is not defined for %', TG_TABLE_NAME
            USING ERRCODE = '23514';
    END IF;

    actor_id := nullif(current_setting('app.actor_user_id', true), '')::uuid;
    client_ip := nullif(current_setting('app.client_ip', true), '')::inet;
    IF current_setting('app.system_job', true) IS DISTINCT FROM 'on'
       AND (actor_id IS NULL OR client_ip IS NULL) THEN
        RAISE EXCEPTION 'app.actor_user_id and app.client_ip are required for writes'
            USING ERRCODE = '23514';
    END IF;

    INSERT INTO "AuditLog" (
        "id", "hospitalId", "actorUserId", "action", "targetType", "targetId",
        "ipAddress", "requestId", "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), tenant_id, actor_id,
        CASE TG_OP WHEN 'INSERT' THEN 'CREATE'::"AuditAction"
                   WHEN 'UPDATE' THEN 'UPDATE'::"AuditAction"
                   ELSE 'DELETE'::"AuditAction" END,
        TG_TABLE_NAME, target_id, client_ip,
        nullif(current_setting('app.request_id', true), '')::uuid,
        transaction_timestamp(), transaction_timestamp()
    );

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'Hospital', 'User', 'Department', 'Doctor', 'DoctorDepartment', 'Patient',
        'Address', 'Room', 'Bed', 'BedAssignment', 'DoctorAvailability',
        'DoctorAvailabilityException', 'Appointment', 'AppointmentReschedule',
        'MedicalRecord', 'MedicalRecordEntry', 'MedicalRecordAmendment',
        'MedicalRecordAttachment', 'Prescription', 'PrescriptionItem', 'Medicine',
        'MedicineBatch', 'LabTest', 'LabReferenceRange', 'LabOrder', 'LabOrderTest',
        'LabResult', 'LabResultObservation', 'LabReportAttachment', 'Invoice',
        'InvoiceItem', 'PaymentAttempt', 'PaymentWebhookReceipt', 'Notification',
        'NotificationPreference', 'NotificationDelivery'
    ]
    LOOP
        EXECUTE format(
            'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I '
            'FOR EACH ROW EXECUTE FUNCTION "medcore_audit_row_change"()',
            table_name || '_audit_row_change',
            table_name
        );
    END LOOP;
END;
$$;
