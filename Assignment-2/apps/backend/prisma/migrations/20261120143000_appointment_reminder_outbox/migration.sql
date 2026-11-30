CREATE TYPE "AppointmentReminderOutboxStatus" AS ENUM ('PENDING', 'CLAIMED', 'COMPLETED', 'FAILED');

CREATE TABLE "AppointmentReminderOutbox" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "notificationDeliveryId" UUID NOT NULL,
    "dueAt" TIMESTAMPTZ(6) NOT NULL,
    "status" "AppointmentReminderOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextDispatchAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimToken" UUID,
    "leaseUntil" TIMESTAMPTZ(6),
    "lastErrorCode" VARCHAR(80),
    "completedAt" TIMESTAMPTZ(6),
    "failedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AppointmentReminderOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AppointmentReminderOutbox_attempt_count" CHECK ("attemptCount" >= 0),
    CONSTRAINT "AppointmentReminderOutbox_claim_lease" CHECK (
        ("status" = 'CLAIMED' AND "claimToken" IS NOT NULL AND "leaseUntil" IS NOT NULL)
        OR ("status" <> 'CLAIMED' AND "claimToken" IS NULL AND "leaseUntil" IS NULL)
    ),
    CONSTRAINT "AppointmentReminderOutbox_terminal_timestamp" CHECK (
        ("status" IN ('COMPLETED', 'FAILED') AND "completedAt" IS NOT NULL)
        OR ("status" IN ('PENDING', 'CLAIMED') AND "completedAt" IS NULL)
    ),
    CONSTRAINT "AppointmentReminderOutbox_failed_timestamp" CHECK (
        ("status" = 'FAILED' AND "failedAt" IS NOT NULL AND length(btrim(coalesce("lastErrorCode", ''))) > 0)
        OR ("status" <> 'FAILED' AND "failedAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "AppointmentReminderOutbox_hospitalId_id_key"
    ON "AppointmentReminderOutbox"("hospitalId", "id");
CREATE UNIQUE INDEX "AppointmentReminderOutbox_hospitalId_notificationDeliveryId_key"
    ON "AppointmentReminderOutbox"("hospitalId", "notificationDeliveryId");
CREATE INDEX "AppointmentReminderOutbox_status_nextDispatchAt_idx"
    ON "AppointmentReminderOutbox"("status", "nextDispatchAt");
CREATE INDEX "AppointmentReminderOutbox_status_leaseUntil_idx"
    ON "AppointmentReminderOutbox"("status", "leaseUntil");

ALTER TABLE "AppointmentReminderOutbox"
    ADD CONSTRAINT "AppointmentReminderOutbox_hospitalId_fkey"
    FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AppointmentReminderOutbox"
    ADD CONSTRAINT "AppointmentReminderOutbox_hospitalId_notificationDeliveryId_fkey"
    FOREIGN KEY ("hospitalId", "notificationDeliveryId")
    REFERENCES "NotificationDelivery"("hospitalId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER "AppointmentReminderOutbox_audit_row_change"
    AFTER INSERT OR UPDATE OR DELETE ON "AppointmentReminderOutbox"
    FOR EACH ROW EXECUTE FUNCTION "medcore_audit_row_change"();
