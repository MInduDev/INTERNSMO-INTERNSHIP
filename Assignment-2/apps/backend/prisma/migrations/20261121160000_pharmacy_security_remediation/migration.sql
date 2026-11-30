SELECT set_config('app.system_job', 'on', false);

ALTER TABLE "Prescription"
    ADD COLUMN IF NOT EXISTS "idempotencyKey" VARCHAR(100);

CREATE UNIQUE INDEX IF NOT EXISTS "Prescription_hospitalId_idempotencyKey_key"
    ON "Prescription"("hospitalId", "idempotencyKey")
    WHERE "idempotencyKey" IS NOT NULL;

WITH duplicate_medicines AS (
    SELECT "id", "hospitalId", "searchName",
           row_number() OVER (PARTITION BY "hospitalId", "searchName" ORDER BY "createdAt", "id") AS duplicate_rank
      FROM "Medicine"
)
UPDATE "Medicine" m
   SET "searchName" = m."searchName" || '-' || substr(m."id"::text, 1, 8)
  FROM duplicate_medicines d
 WHERE m."hospitalId" = d."hospitalId"
   AND m."id" = d."id"
   AND d."duplicate_rank" > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "Medicine_hospitalId_searchName_key"
    ON "Medicine"("hospitalId", "searchName");
