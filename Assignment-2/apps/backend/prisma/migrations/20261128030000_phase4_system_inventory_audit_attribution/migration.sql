CREATE OR REPLACE FUNCTION "medcore_inventory_movement_audit"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO "AuditLog" (
        "id", "hospitalId", "actorUserId", "action", "targetType", "targetId",
        "ipAddress", "requestId", "occurredAt", "createdAt"
    )
    VALUES (
        gen_random_uuid(), NEW."hospitalId",
        nullif(current_setting('app.actor_user_id', true), '')::uuid,
        'CREATE', 'InventoryMovement', NEW."id",
        nullif(current_setting('app.client_ip', true), '')::inet,
        nullif(current_setting('app.request_id', true), '')::uuid,
        NEW."occurredAt", transaction_timestamp()
    );
    RETURN NEW;
END;
$$;
