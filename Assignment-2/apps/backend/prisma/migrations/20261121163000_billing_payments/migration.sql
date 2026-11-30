SELECT set_config('app.system_job', 'on', false);

ALTER TYPE "InvoiceItemCategory" ADD VALUE IF NOT EXISTS 'PROCEDURE';
ALTER TYPE "InvoiceItemCategory" ADD VALUE IF NOT EXISTS 'OTHER';

ALTER TABLE "Department" ADD COLUMN IF NOT EXISTS "consultationFee" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "LabTest" ADD COLUMN IF NOT EXISTS "price" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "invoiceNumber" VARCHAR(40);
UPDATE "Invoice"
   SET "invoiceNumber" = 'INV-' || to_char("createdAt", 'YYYY') || '-' || upper(substr(replace("id"::text, '-', ''), 1, 12))
 WHERE "invoiceNumber" IS NULL;
ALTER TABLE "Invoice" ALTER COLUMN "invoiceNumber" SET NOT NULL;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "InvoiceItem" ADD COLUMN IF NOT EXISTS "sourceKey" VARCHAR(160);
ALTER TABLE "PaymentAttempt" ADD COLUMN IF NOT EXISTS "providerOrderId" VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_hospitalId_invoiceNumber_key"
    ON "Invoice"("hospitalId", "invoiceNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceItem_hospitalId_invoiceId_sourceKey_key"
    ON "InvoiceItem"("hospitalId", "invoiceId", "sourceKey");

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentAttempt_hospitalId_invoiceId_succeeded_key"
    ON "PaymentAttempt"("hospitalId", "invoiceId")
    WHERE "status" = 'SUCCEEDED';
