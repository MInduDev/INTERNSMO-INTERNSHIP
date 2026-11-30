CREATE OR REPLACE FUNCTION "medcore_inventory_movement_audit"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    actor_id uuid;
BEGIN
    IF current_setting('app.system_job', true) = 'on'
       AND NEW."actorUserId" IS NULL THEN
        actor_id := nullif(current_setting('app.actor_user_id', true), '')::uuid;
    ELSE
        actor_id := NEW."actorUserId";
    END IF;

    INSERT INTO "AuditLog" (
        "id", "hospitalId", "actorUserId", "action", "targetType", "targetId",
        "ipAddress", "requestId", "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), NEW."hospitalId", actor_id,
        'CREATE', 'InventoryMovement', NEW."id",
        nullif(current_setting('app.client_ip', true), '')::inet,
        nullif(current_setting('app.request_id', true), '')::uuid,
        NEW."occurredAt", transaction_timestamp()
    );
    RETURN NEW;
END;
$$;
