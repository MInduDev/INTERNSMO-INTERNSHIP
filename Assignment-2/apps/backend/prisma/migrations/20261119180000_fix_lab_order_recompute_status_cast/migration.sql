-- Compare shared-trigger status values as text because the three source tables
-- use different enum types for their status columns.
CREATE OR REPLACE FUNCTION "medcore_recompute_lab_order"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target_hospital_id uuid;
    target_order_id uuid;
    order_row record;
    active_tests integer;
    approved_tests integer;
    uploaded_tests integer;
    work_started boolean;
    desired_status "LabOrderStatus";
    actor_role "UserRole";
    actor_active boolean;
BEGIN
    target_hospital_id := NEW."hospitalId";
    IF TG_TABLE_NAME = 'LabOrder' THEN
        target_order_id := NEW."id";
    ELSIF TG_TABLE_NAME = 'LabOrderTest' THEN
        target_order_id := NEW."labOrderId";
    ELSE
        SELECT t."labOrderId" INTO target_order_id
          FROM "LabOrderTest" t
         WHERE t."hospitalId" = target_hospital_id
           AND t."id" = NEW."orderTestId";
    END IF;

    SELECT "status", "sampleCollectedAt"
      INTO order_row
      FROM "LabOrder"
     WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row."status" = 'CANCELLED' OR order_row."sampleCollectedAt" IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_TABLE_NAME = 'LabOrderTest'
       AND TG_OP = 'UPDATE'
       AND OLD."status"::text = 'PENDING'
       AND NEW."status"::text = 'PROCESSING' THEN
        IF current_setting('app.actor_user_id', true) IS NULL THEN
            RAISE EXCEPTION 'LabTest processing requires app.actor_user_id'
                USING ERRCODE = '23514';
        END IF;
        SELECT "role", "isActive" INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = target_hospital_id
           AND "id" = current_setting('app.actor_user_id', true)::uuid;
        IF NOT FOUND OR NOT actor_active OR actor_role <> 'LAB_TECHNICIAN' THEN
            RAISE EXCEPTION 'only an active Lab Technician can start processing'
                USING ERRCODE = '23514';
        END IF;
        UPDATE "LabOrder"
           SET "processingStartedAt" = coalesce("processingStartedAt", transaction_timestamp()),
               "processingStartedByUserId" = coalesce(
                   "processingStartedByUserId",
                   current_setting('app.actor_user_id', true)::uuid
               ),
               "status" = 'PROCESSING',
               "updatedAt" = transaction_timestamp()
         WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id;
    END IF;

    SELECT count(*),
           count(*) FILTER (WHERE latest."status" = 'APPROVED'),
           count(*) FILTER (WHERE latest."status" IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
           bool_or(t."status" = 'PROCESSING' OR latest."status" IS NOT NULL)
      INTO active_tests, approved_tests, uploaded_tests, work_started
      FROM "LabOrderTest" t
      LEFT JOIN LATERAL (
          SELECT r."status"
            FROM "LabResult" r
           WHERE r."hospitalId" = t."hospitalId" AND r."orderTestId" = t."id"
           ORDER BY r."revision" DESC
           LIMIT 1
      ) latest ON true
     WHERE t."hospitalId" = target_hospital_id
       AND t."labOrderId" = target_order_id
       AND t."status" <> 'CANCELLED';

    IF active_tests = 0 THEN
        RETURN NEW;
    ELSIF approved_tests = active_tests THEN
        desired_status := 'APPROVED';
    ELSIF uploaded_tests = active_tests THEN
        desired_status := 'RESULTS_UPLOADED';
    ELSIF coalesce(work_started, false) THEN
        desired_status := 'PROCESSING';
    ELSE
        desired_status := 'SAMPLE_COLLECTED';
    END IF;

    IF order_row."status" IS DISTINCT FROM desired_status THEN
        UPDATE "LabOrder"
           SET "status" = desired_status,
               "updatedAt" = transaction_timestamp()
         WHERE "hospitalId" = target_hospital_id AND "id" = target_order_id;
    END IF;
    RETURN NEW;
END;
$$;
