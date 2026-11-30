ALTER TABLE "InvoiceItem" DROP CONSTRAINT IF EXISTS "InvoiceItem_source_category";
ALTER TABLE "InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_source_category" CHECK (
        ("category" = 'LAB' AND "labOrderTestId" IS NOT NULL AND "prescriptionItemId" IS NULL)
        OR ("category" = 'PHARMACY' AND "prescriptionItemId" IS NOT NULL AND "labOrderTestId" IS NULL)
        OR ("category" IN ('CONSULTATION', 'ROOM', 'PROCEDURE', 'OTHER')
            AND "labOrderTestId" IS NULL AND "prescriptionItemId" IS NULL)
    );
