SELECT set_config('app.system_job', 'on', false);

ALTER TABLE "PaymentAttempt" ADD COLUMN IF NOT EXISTS "receiptNote" VARCHAR(250);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentAttempt_hospitalId_method_providerPaymentId_key"
    ON "PaymentAttempt"("hospitalId", "method", "providerPaymentId");

CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceItem_hospitalId_labOrderTestId_key"
    ON "InvoiceItem"("hospitalId", "labOrderTestId");
