-- Phase 5: Add follow-up tracking fields to Appointment
-- Allows doctors to record a recommended follow-up date and optional note
-- after completing an encounter, surfacing it in the doctor dashboard calendar.

ALTER TABLE "Appointment"
  ADD COLUMN IF NOT EXISTS "followUpDate" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "followUpNote" VARCHAR(500);

CREATE INDEX IF NOT EXISTS "Appointment_hospitalId_doctorId_followUpDate_idx"
  ON "Appointment" ("hospitalId", "doctorId", "followUpDate")
  WHERE "followUpDate" IS NOT NULL;
