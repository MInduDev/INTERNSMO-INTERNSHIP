-- Forward Pharmacy hardening: require a Pharmacist for user-originated stock mutations
-- and prevent a DISPENSE movement from exceeding its signed prescription quantity.

ALTER TABLE "Medicine"
    ADD CONSTRAINT "Medicine_name_nonblank" CHECK (length(btrim("name")) > 0),
    ADD CONSTRAINT "Medicine_search_name_nonblank" CHECK (length(btrim("searchName")) > 0),
    ADD CONSTRAINT "Medicine_stock_unit_nonblank" CHECK (length(btrim("stockUnit")) > 0);

CREATE OR REPLACE FUNCTION "medcore_apply_inventory_movement"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    batch_row record;
    item_row record;
    actor_role "UserRole";
    actor_active boolean;
    local_today date;
    next_available numeric(12,3);
    next_quarantined numeric(12,3);
    dispensed numeric(12,3);
    client_ip inet;
BEGIN
    SELECT b."quantityOnHand", b."quantityQuarantined", b."expiresOn", b."medicineId", h."timezone"
      INTO batch_row
      FROM "MedicineBatch" b
      JOIN "Hospital" h ON h."id" = b."hospitalId"
     WHERE b."hospitalId" = NEW."hospitalId" AND b."id" = NEW."batchId"
     FOR UPDATE OF b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'medicine batch not found' USING ERRCODE = '23503';
    END IF;

    local_today := (transaction_timestamp() AT TIME ZONE batch_row."timezone")::date;
    next_available := batch_row."quantityOnHand" + NEW."availableDelta";
    next_quarantined := batch_row."quantityQuarantined" + NEW."quarantinedDelta";
    IF next_available < 0 OR next_quarantined < 0 THEN
        RAISE EXCEPTION 'inventory movement would create a negative balance'
            USING ERRCODE = '23514';
    END IF;
    IF NEW."availableDelta" = 0 AND NEW."quarantinedDelta" = 0 THEN
        RAISE EXCEPTION 'zero-quantity inventory movement is not allowed'
            USING ERRCODE = '23514';
    END IF;
    IF NEW."availableDelta" > 0 AND batch_row."expiresOn" <= local_today THEN
        RAISE EXCEPTION 'expired stock cannot increase available quantity'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."actorUserId" IS NULL THEN
        IF NEW."movementType" <> 'QUARANTINE'
           OR NEW."reason" IS DISTINCT FROM 'AUTO_EXPIRED'
           OR NEW."idempotencyKey" IS DISTINCT FROM (
                'AUTO_EXPIRE:' || NEW."batchId"::text || ':' || batch_row."expiresOn"::text
           )
           OR batch_row."expiresOn" > local_today
           OR NEW."availableDelta" <> -batch_row."quantityOnHand"
           OR NEW."quarantinedDelta" <> batch_row."quantityOnHand" THEN
            RAISE EXCEPTION 'null actor is reserved for deterministic expired-stock quarantine'
                USING ERRCODE = '23514';
        END IF;
    ELSE
        SELECT "role", "isActive"
          INTO actor_role, actor_active
          FROM "User"
         WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."actorUserId";
        IF NOT FOUND OR NOT actor_active THEN
            RAISE EXCEPTION 'inventory actor must be an active same-hospital user'
                USING ERRCODE = '23514';
        END IF;
        IF actor_role <> 'PHARMACIST' THEN
            RAISE EXCEPTION 'user-originated inventory movements require a Pharmacist'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    CASE NEW."movementType"
        WHEN 'RECEIPT' THEN
            IF NOT (
                (NEW."availableDelta" > 0 AND NEW."quarantinedDelta" = 0)
                OR (NEW."availableDelta" = 0 AND NEW."quarantinedDelta" > 0)
            ) THEN RAISE EXCEPTION 'RECEIPT must add to exactly one balance' USING ERRCODE = '23514'; END IF;
        WHEN 'DISPENSE' THEN
            IF NEW."prescriptionItemId" IS NULL
               OR NEW."availableDelta" >= 0
               OR NEW."quarantinedDelta" <> 0
               OR batch_row."expiresOn" <= local_today THEN
                RAISE EXCEPTION 'DISPENSE requires a prescription item and negative unexpired available stock'
                    USING ERRCODE = '23514';
            END IF;

            SELECT pi."id", pi."quantity", pi."medicineId", pi."prescriptionId",
                   p."signedAt"
              INTO item_row
              FROM "PrescriptionItem" pi
              JOIN "Prescription" p
                ON p."hospitalId" = pi."hospitalId"
               AND p."id" = pi."prescriptionId"
             WHERE pi."hospitalId" = NEW."hospitalId"
               AND pi."id" = NEW."prescriptionItemId"
             FOR UPDATE OF pi;
            IF NOT FOUND OR item_row."signedAt" IS NULL THEN
                RAISE EXCEPTION 'dispense requires a signed prescription item'
                    USING ERRCODE = '23514';
            END IF;
            IF item_row."quantity" IS NULL
               OR item_row."quantity" <= 0
               OR item_row."medicineId" IS DISTINCT FROM batch_row."medicineId" THEN
                RAISE EXCEPTION 'dispense medicine and quantity must match the prescription item'
                    USING ERRCODE = '23514';
            END IF;
            SELECT coalesce(sum(abs(im."availableDelta")), 0)
              INTO dispensed
              FROM "InventoryMovement" im
             WHERE im."hospitalId" = NEW."hospitalId"
               AND im."prescriptionItemId" = NEW."prescriptionItemId"
               AND im."movementType" = 'DISPENSE';
            IF dispensed + abs(NEW."availableDelta") > item_row."quantity" THEN
                RAISE EXCEPTION 'dispense quantity exceeds the signed prescription quantity'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'QUARANTINE' THEN
            IF NEW."availableDelta" >= 0 OR NEW."quarantinedDelta" <= 0
               OR NEW."availableDelta" + NEW."quarantinedDelta" <> 0 THEN
                RAISE EXCEPTION 'QUARANTINE must transfer equal available units to quarantine'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'RELEASE_FROM_QUARANTINE' THEN
            IF NEW."availableDelta" <= 0 OR NEW."quarantinedDelta" >= 0
               OR NEW."availableDelta" + NEW."quarantinedDelta" <> 0
               OR batch_row."expiresOn" <= local_today
               OR length(btrim(coalesce(NEW."reason", ''))) = 0
               OR NEW."actorUserId" IS NULL OR actor_role <> 'PHARMACIST' THEN
                RAISE EXCEPTION 'release requires equal unexpired stock transfer, reason and Pharmacist'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'ADJUSTMENT' THEN
            IF NEW."quarantinedDelta" <> 0 OR NEW."availableDelta" = 0
               OR length(btrim(coalesce(NEW."reason", ''))) = 0
               OR NEW."actorUserId" IS NULL OR actor_role <> 'PHARMACIST'
               OR (NEW."availableDelta" > 0 AND (
                    batch_row."expiresOn" <= local_today OR batch_row."quantityQuarantined" <> 0
               )) THEN
                RAISE EXCEPTION 'ADJUSTMENT is limited to reasoned available-stock discrepancies by a Pharmacist'
                    USING ERRCODE = '23514';
            END IF;
        WHEN 'WRITE_OFF' THEN
            IF NEW."availableDelta" <> 0 OR NEW."quarantinedDelta" >= 0
               OR length(btrim(coalesce(NEW."reason", ''))) = 0
               OR NEW."actorUserId" IS NULL OR actor_role <> 'PHARMACIST' THEN
                RAISE EXCEPTION 'WRITE_OFF requires quarantined stock, reason and Pharmacist'
                    USING ERRCODE = '23514';
            END IF;
    END CASE;

    IF NEW."actorUserId" IS NOT NULL THEN
        client_ip := nullif(current_setting('app.client_ip', true), '')::inet;
        IF client_ip IS NULL THEN
            RAISE EXCEPTION 'app.client_ip must be set for user-initiated inventory movements'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    UPDATE "MedicineBatch"
       SET "quantityOnHand" = next_available,
           "quantityQuarantined" = next_quarantined,
           "updatedAt" = transaction_timestamp()
     WHERE "hospitalId" = NEW."hospitalId" AND "id" = NEW."batchId";
    RETURN NEW;
END;
$$;
