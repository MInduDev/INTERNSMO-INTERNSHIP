-- A dedicated internal tenant gives platform Super Admins a valid home Hospital
-- without making that tenant appear in customer hospital workflows.
ALTER TABLE "Hospital"
    ADD COLUMN "isPlatformTenant" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "Hospital_single_platform_tenant"
    ON "Hospital" ("isPlatformTenant")
    WHERE "isPlatformTenant" = true;

-- Keep AuditLog.hospitalId as the affected/customer tenant FK. Actor identity
-- remains a separate FK to User.id so a platform actor can be recorded against
-- a customer tenant without changing the actor's home Hospital.
ALTER TABLE "AuditLog"
    DROP CONSTRAINT "AuditLog_hospitalId_actorUserId_fkey";
ALTER TABLE "AuditLog"
    ADD CONSTRAINT "AuditLog_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION "medcore_validate_audit_actor"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    context_actor_id uuid;
    actor_hospital_id uuid;
    actor_role "UserRole";
    actor_active boolean;
BEGIN
    IF current_setting('app.system_job', true) = 'on' AND NEW."actorUserId" IS NULL THEN
        RETURN NEW;
    END IF;

    context_actor_id := nullif(current_setting('app.actor_user_id', true), '')::uuid;
    IF context_actor_id IS NULL OR NEW."actorUserId" IS DISTINCT FROM context_actor_id THEN
        RAISE EXCEPTION 'AuditLog actor must match the authenticated transaction actor'
            USING ERRCODE = '23514';
    END IF;

    SELECT "hospitalId", "role", "isActive"
      INTO actor_hospital_id, actor_role, actor_active
      FROM "User"
     WHERE "id" = context_actor_id;
    IF NOT FOUND OR NOT actor_active THEN
        RAISE EXCEPTION 'AuditLog actor must be an active user'
            USING ERRCODE = '23514';
    END IF;

    IF actor_hospital_id <> NEW."hospitalId" AND actor_role <> 'SUPER_ADMIN' THEN
        RAISE EXCEPTION 'Only Super Admin may audit actions against another hospital'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "AuditLog_actor_context_guard"
    BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_audit_actor"();

CREATE OR REPLACE FUNCTION "medcore_validate_platform_tenant"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    platform_tenant boolean;
BEGIN
    SELECT "isPlatformTenant" INTO platform_tenant
      FROM "Hospital"
     WHERE "id" = NEW."hospitalId";
    IF NOT FOUND OR platform_tenant IS DISTINCT FROM (NEW."role" = 'SUPER_ADMIN') THEN
        RAISE EXCEPTION 'Super Admin accounts must belong to the platform tenant and other roles must belong to customer hospitals'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "User_platform_tenant_role_guard"
    BEFORE INSERT OR UPDATE ON "User"
    FOR EACH ROW EXECUTE FUNCTION "medcore_validate_platform_tenant"();

CREATE OR REPLACE FUNCTION "medcore_prevent_platform_tenant_reclassification"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."isPlatformTenant" IS DISTINCT FROM OLD."isPlatformTenant" THEN
        RAISE EXCEPTION 'Hospital platform-tenant classification is immutable'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Hospital_platform_tenant_immutable"
    BEFORE UPDATE OF "isPlatformTenant" ON "Hospital"
    FOR EACH ROW EXECUTE FUNCTION "medcore_prevent_platform_tenant_reclassification"();
