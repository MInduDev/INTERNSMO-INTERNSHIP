ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CANCELLED';

ALTER TABLE "Notification"
  ADD COLUMN "idempotencyKey" VARCHAR(160),
  ADD COLUMN "readAt" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "Notification_hospitalId_idempotencyKey_key"
  ON "Notification"("hospitalId", "idempotencyKey")
  WHERE "idempotencyKey" IS NOT NULL;
