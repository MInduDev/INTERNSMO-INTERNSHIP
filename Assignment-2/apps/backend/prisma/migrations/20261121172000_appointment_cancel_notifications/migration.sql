ALTER TABLE "Notification" DROP CONSTRAINT "Notification_event_source";

ALTER TABLE "Notification"
    ADD CONSTRAINT "Notification_event_source" CHECK (
        (
            "eventType" IN ('APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED',
                'APPOINTMENT_REMINDER_24H', 'APPOINTMENT_REMINDER_1H', 'EMERGENCY_APPOINTMENT')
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

CREATE OR REPLACE FUNCTION "medcore_validate_cancelled_appointment_notification"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    appointment_status text;
BEGIN
    IF NEW."eventType" = 'APPOINTMENT_CANCELLED' THEN
        SELECT "status"::text INTO appointment_status
          FROM "Appointment"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."appointmentId"
         FOR KEY SHARE;
        IF appointment_status IS DISTINCT FROM 'CANCELLED' THEN
            RAISE EXCEPTION 'appointment-cancelled notification requires CANCELLED appointment'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Notification_cancelled_appointment_state"
    BEFORE INSERT ON "Notification"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_cancelled_appointment_notification"();
