DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM "BedAssignment"
         WHERE "endedAt" IS NULL
         GROUP BY "hospitalId", "bedId"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Cannot add active bed uniqueness: duplicate active assignments exist for a bed';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM "BedAssignment"
         WHERE "endedAt" IS NULL
         GROUP BY "hospitalId", "patientId"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Cannot add active patient uniqueness: duplicate active assignments exist for a patient';
    END IF;
END
$$;

CREATE UNIQUE INDEX "BedAssignment_active_bed_unique_idx"
    ON "BedAssignment" ("hospitalId", "bedId")
    WHERE "endedAt" IS NULL;

CREATE UNIQUE INDEX "BedAssignment_active_patient_unique_idx"
    ON "BedAssignment" ("hospitalId", "patientId")
    WHERE "endedAt" IS NULL;
