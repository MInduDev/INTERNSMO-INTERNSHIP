CREATE OR REPLACE FUNCTION "medcore_normalize_system_inventory_actor"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."movementType"::text = 'QUARANTINE'
       AND NEW."reason" = 'AUTO_EXPIRED'
       AND NEW."actorUserId" IS NOT NULL
       AND current_setting('app.system_job', true) = 'on'
       AND nullif(current_setting('app.actor_user_id', true), '')::uuid = NEW."actorUserId"
       AND EXISTS (
            SELECT 1
              FROM "User" u
              JOIN "Hospital" h ON h."id" = u."hospitalId"
             WHERE u."id" = NEW."actorUserId"
               AND u."role"::text = 'SYSTEM'
               AND u."isActive" = true
               AND h."isPlatformTenant" = true
       ) THEN
        NEW."actorUserId" := NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "InventoryMovement_00_system_actor_normalize"
BEFORE INSERT ON "InventoryMovement"
FOR EACH ROW EXECUTE FUNCTION "medcore_normalize_system_inventory_actor"();
