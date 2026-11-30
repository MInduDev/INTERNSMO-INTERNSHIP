CREATE OR REPLACE FUNCTION "medcore_guard_medical_record"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    appointment_status "AppointmentStatus";
    appointment_doctor_id uuid;
    doctor_user_id uuid;
    doctor_active boolean;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'MedicalRecord is append-only' USING ERRCODE = '23514';
    END IF;

    SELECT "status", "doctorId"
      INTO appointment_status, appointment_doctor_id
      FROM "Appointment"
     WHERE "hospitalId" = NEW."hospitalId"
       AND "id" = NEW."appointmentId"
       AND "deletedAt" IS NULL;
    IF NOT FOUND OR appointment_status <> 'IN_PROGRESS'
       OR appointment_doctor_id <> NEW."createdByDoctorId" THEN
        RAISE EXCEPTION 'medical record must match an in-progress assigned-doctor encounter'
            USING ERRCODE = '23514';
    END IF;

    SELECT "userId", "isActive"
      INTO doctor_user_id, doctor_active
      FROM "Doctor"
     WHERE "hospitalId" = NEW."hospitalId"
       AND "id" = NEW."createdByDoctorId"
       AND "deletedAt" IS NULL;
    IF NOT FOUND OR NOT doctor_active
       OR doctor_user_id IS DISTINCT FROM nullif(current_setting('app.actor_user_id', true), '')::uuid THEN
        RAISE EXCEPTION 'medical record author must be the active assigned Doctor'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "MedicalRecord_append_only"
    BEFORE INSERT OR UPDATE OR DELETE ON "MedicalRecord"
    FOR EACH ROW EXECUTE FUNCTION "medcore_guard_medical_record"();

CREATE TRIGGER "MedicalRecordAttachment_immutable"
    BEFORE UPDATE OR DELETE ON "MedicalRecordAttachment"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();

ALTER TABLE "MedicalRecordAttachment"
    ADD CONSTRAINT "MedicalRecordAttachment_private_tenant_key" CHECK (
        "storageKey" LIKE "hospitalId"::text || '/medical-records/' || "medicalRecordId"::text || '/%'
    );
