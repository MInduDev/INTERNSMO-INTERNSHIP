ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'SYSTEM';

CREATE OR REPLACE FUNCTION "medcore_validate_audit_actor"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    context_actor_id uuid;
    actor_hospital_id uuid;
    actor_role text;
    actor_active boolean;
BEGIN
    IF current_setting('app.system_job', true) = 'on' AND NEW."actorUserId" IS NULL THEN
        RETURN NEW;
    END IF;

    context_actor_id := nullif(current_setting('app.actor_user_id', true), '')::uuid;
    IF context_actor_id IS NULL OR NEW."actorUserId" IS DISTINCT FROM context_actor_id THEN
        RAISE EXCEPTION 'AuditLog actor must match the transaction actor'
            USING ERRCODE = '23514';
    END IF;

    SELECT "hospitalId", "role"::text, "isActive"
      INTO actor_hospital_id, actor_role, actor_active
      FROM "User"
     WHERE "id" = context_actor_id;
    IF NOT FOUND OR NOT actor_active THEN
        RAISE EXCEPTION 'AuditLog actor must be an active user'
            USING ERRCODE = '23514';
    END IF;
    IF actor_role = 'SYSTEM' AND current_setting('app.system_job', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'SYSTEM may only act in a system-job transaction'
            USING ERRCODE = '23514';
    END IF;
    IF actor_hospital_id <> NEW."hospitalId"
       AND actor_role <> 'SUPER_ADMIN'
       AND NOT (actor_role = 'SYSTEM' AND current_setting('app.system_job', true) = 'on') THEN
        RAISE EXCEPTION 'Only platform actors may audit actions against another hospital'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "medcore_validate_platform_tenant"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    platform_tenant boolean;
    role_name text;
BEGIN
    SELECT "isPlatformTenant" INTO platform_tenant
      FROM "Hospital"
     WHERE "id" = NEW."hospitalId";
    role_name := NEW."role"::text;
    IF NOT FOUND
       OR (platform_tenant AND role_name NOT IN ('SUPER_ADMIN', 'SYSTEM'))
       OR (NOT platform_tenant AND role_name IN ('SUPER_ADMIN', 'SYSTEM')) THEN
        RAISE EXCEPTION 'SYSTEM and Super Admin accounts must belong to the platform tenant'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "medcore_quarantine_expired_batch"(
    p_hospital_id uuid,
    p_batch_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
    batch_row record;
    local_today date;
    movement_key text;
    system_actor_id uuid;
BEGIN
    IF current_setting('app.system_job', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Expired-batch quarantine requires a system-job transaction'
            USING ERRCODE = '23514';
    END IF;
    system_actor_id := nullif(current_setting('app.actor_user_id', true), '')::uuid;
    IF system_actor_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM "User"
         WHERE "id" = system_actor_id AND "role"::text = 'SYSTEM' AND "isActive" = true
    ) THEN
        RAISE EXCEPTION 'Expired-batch quarantine requires the SYSTEM service principal'
            USING ERRCODE = '23514';
    END IF;

    SELECT b."quantityOnHand", b."expiresOn", h."timezone"
      INTO batch_row
      FROM "MedicineBatch" b
      JOIN "Hospital" h ON h."id" = b."hospitalId"
     WHERE b."hospitalId" = p_hospital_id AND b."id" = p_batch_id
     FOR UPDATE OF b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'medicine batch not found' USING ERRCODE = '23503';
    END IF;

    local_today := (transaction_timestamp() AT TIME ZONE batch_row."timezone")::date;
    IF batch_row."expiresOn" > local_today OR batch_row."quantityOnHand" <= 0 THEN
        RETURN false;
    END IF;

    movement_key := 'AUTO_EXPIRE:' || p_batch_id::text || ':' || batch_row."expiresOn"::text;
    IF EXISTS (
        SELECT 1 FROM "InventoryMovement"
         WHERE "hospitalId" = p_hospital_id AND "idempotencyKey" = movement_key
    ) THEN
        RETURN false;
    END IF;

    INSERT INTO "InventoryMovement" (
        "id", "hospitalId", "batchId", "actorUserId", "movementType",
        "availableDelta", "quarantinedDelta", "reason", "idempotencyKey",
        "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), p_hospital_id, p_batch_id, system_actor_id, 'QUARANTINE',
        -batch_row."quantityOnHand", batch_row."quantityOnHand", 'AUTO_EXPIRED',
        movement_key, transaction_timestamp(), transaction_timestamp()
    );
    RETURN true;
END;
$$;
