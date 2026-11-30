CREATE TYPE "PrescriptionStatus" AS ENUM ('DRAFT', 'SIGNED');

ALTER TABLE "Prescription"
  ADD COLUMN "status" "PrescriptionStatus" NOT NULL DEFAULT 'DRAFT';

UPDATE "Prescription"
SET "status" = 'SIGNED'
WHERE "signedAt" IS NOT NULL;

ALTER TABLE "PrescriptionItem"
  ADD COLUMN "routeOfAdministration" VARCHAR(80),
  ADD COLUMN "refillsRemaining" INTEGER NOT NULL DEFAULT 0;
