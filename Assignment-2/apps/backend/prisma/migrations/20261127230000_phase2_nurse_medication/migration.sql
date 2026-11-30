CREATE TYPE "MedicationAdministrationStatus" AS ENUM ('GIVEN', 'NOT_GIVEN');

CREATE UNIQUE INDEX "Prescription_hospitalId_id_patientId_key" ON "Prescription"("hospitalId", "id", "patientId");
CREATE UNIQUE INDEX "PrescriptionItem_hospitalId_id_prescriptionId_patientId_key" ON "PrescriptionItem"("hospitalId", "id", "prescriptionId", "patientId");

CREATE TABLE "NursePatientAssignment" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "nurseUserId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "assignedByUserId" UUID NOT NULL,
    "reassignedByUserId" UUID,
    "endedByUserId" UUID,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(6),
    "reason" VARCHAR(500),
    "endedReason" VARCHAR(500),
    "replacementForId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "NursePatientAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NursePatientAssignment_hospitalId_id_key" ON "NursePatientAssignment"("hospitalId", "id");
CREATE UNIQUE INDEX "NursePatientAssignment_active_pair_key" ON "NursePatientAssignment"("hospitalId", "nurseUserId", "patientId") WHERE "endedAt" IS NULL;
CREATE INDEX "NursePatientAssignment_hospitalId_nurseUserId_endedAt_idx" ON "NursePatientAssignment"("hospitalId", "nurseUserId", "endedAt");
CREATE INDEX "NursePatientAssignment_hospitalId_patientId_endedAt_idx" ON "NursePatientAssignment"("hospitalId", "patientId", "endedAt");
CREATE INDEX "NursePatientAssignment_hospitalId_endedAt_nurseUserId_idx" ON "NursePatientAssignment"("hospitalId", "endedAt", "nurseUserId");

ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_nurse_fkey" FOREIGN KEY ("hospitalId", "nurseUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_patient_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_assignedBy_fkey" FOREIGN KEY ("hospitalId", "assignedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_reassignedBy_fkey" FOREIGN KEY ("hospitalId", "reassignedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NursePatientAssignment" ADD CONSTRAINT "NursePatientAssignment_endedBy_fkey" FOREIGN KEY ("hospitalId", "endedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MedicationAdministration" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "prescriptionId" UUID NOT NULL,
    "prescriptionItemId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "nurseUserId" UUID NOT NULL,
    "status" "MedicationAdministrationStatus" NOT NULL,
    "reasonCiphertext" BYTEA,
    "encryptionKeyVersion" INTEGER,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "idempotencyKey" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MedicationAdministration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MedicationAdministration_hospitalId_id_key" ON "MedicationAdministration"("hospitalId", "id");
CREATE UNIQUE INDEX "MedicationAdministration_hospitalId_idempotencyKey_key" ON "MedicationAdministration"("hospitalId", "idempotencyKey");
CREATE INDEX "MedicationAdministration_hospitalId_prescriptionItemId_createdAt_idx" ON "MedicationAdministration"("hospitalId", "prescriptionItemId", "createdAt");
CREATE INDEX "MedicationAdministration_hospitalId_patientId_occurredAt_idx" ON "MedicationAdministration"("hospitalId", "patientId", "occurredAt");
CREATE INDEX "MedicationAdministration_hospitalId_nurseUserId_createdAt_idx" ON "MedicationAdministration"("hospitalId", "nurseUserId", "createdAt");

ALTER TABLE "MedicationAdministration" ADD CONSTRAINT "MedicationAdministration_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministration" ADD CONSTRAINT "MedicationAdministration_prescription_fkey" FOREIGN KEY ("hospitalId", "prescriptionId", "patientId") REFERENCES "Prescription"("hospitalId", "id", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministration" ADD CONSTRAINT "MedicationAdministration_item_fkey" FOREIGN KEY ("hospitalId", "prescriptionItemId", "prescriptionId", "patientId") REFERENCES "PrescriptionItem"("hospitalId", "id", "prescriptionId", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministration" ADD CONSTRAINT "MedicationAdministration_patient_fkey" FOREIGN KEY ("hospitalId", "patientId") REFERENCES "Patient"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministration" ADD CONSTRAINT "MedicationAdministration_nurse_fkey" FOREIGN KEY ("hospitalId", "nurseUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MedicationAdministrationCorrection" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "administrationId" UUID NOT NULL,
    "correctedByUserId" UUID NOT NULL,
    "status" "MedicationAdministrationStatus" NOT NULL,
    "reasonCiphertext" BYTEA NOT NULL,
    "encryptionKeyVersion" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MedicationAdministrationCorrection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MedicationAdministrationCorrection_hospitalId_id_key" ON "MedicationAdministrationCorrection"("hospitalId", "id");
CREATE INDEX "MedicationAdministrationCorrection_hospitalId_administrationId_createdAt_idx" ON "MedicationAdministrationCorrection"("hospitalId", "administrationId", "createdAt");

ALTER TABLE "MedicationAdministrationCorrection" ADD CONSTRAINT "MedicationAdministrationCorrection_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministrationCorrection" ADD CONSTRAINT "MedicationAdministrationCorrection_administration_fkey" FOREIGN KEY ("hospitalId", "administrationId") REFERENCES "MedicationAdministration"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MedicationAdministrationCorrection" ADD CONSTRAINT "MedicationAdministrationCorrection_correctedBy_fkey" FOREIGN KEY ("hospitalId", "correctedByUserId") REFERENCES "User"("hospitalId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
