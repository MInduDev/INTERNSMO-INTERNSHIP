-- Forward-only Laboratory enhancement: explicit specimen identification.
ALTER TABLE "LabOrder"
  ADD COLUMN "sampleIdentifier" VARCHAR(100);

CREATE UNIQUE INDEX "LabOrder_hospital_sampleIdentifier_key"
  ON "LabOrder" ("hospitalId", "sampleIdentifier")
  WHERE "sampleIdentifier" IS NOT NULL;
