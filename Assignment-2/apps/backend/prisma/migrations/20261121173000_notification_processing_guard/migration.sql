CREATE OR REPLACE FUNCTION "medcore_guard_notification_delivery"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'QUEUED' OR NEW."attemptCount" <> 0
           OR NEW."sentAt" IS NOT NULL OR NEW."failedAt" IS NOT NULL
           OR NEW."sanitizedErrorCode" IS NOT NULL THEN
            RAISE EXCEPTION 'delivery must start QUEUED with zero attempts'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."hospitalId" IS DISTINCT FROM OLD."hospitalId"
       OR NEW."notificationId" IS DISTINCT FROM OLD."notificationId"
       OR NEW."channel" IS DISTINCT FROM OLD."channel"
       OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" THEN
        RAISE EXCEPTION 'delivery identity and expiry are immutable'
            USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'SENT' THEN
        RAISE EXCEPTION 'SENT delivery is terminal' USING ERRCODE = '23514';
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'QUEUED'
       AND NEW."attemptCount" = OLD."attemptCount" + 1
       AND NEW."failedAt" IS NOT DISTINCT FROM OLD."failedAt"
       AND NEW."sanitizedErrorCode" IS NOT DISTINCT FROM OLD."sanitizedErrorCode"
       AND NEW."queuedAt" IS NOT DISTINCT FROM OLD."queuedAt"
       AND NEW."sentAt" IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'QUEUED'
       AND NEW."attemptCount" = OLD."attemptCount"
       AND OLD."attemptCount" > 0
       AND NEW."queuedAt" > OLD."queuedAt"
       AND NEW."failedAt" IS NOT NULL
       AND length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) > 0
       AND NEW."sentAt" IS NULL
       AND NEW."expiresAt" > transaction_timestamp() THEN
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'PROCESSING' THEN
        IF NEW."attemptCount" <> OLD."attemptCount" + 1
           OR NEW."queuedAt" < OLD."queuedAt"
           OR NEW."sentAt" IS NOT NULL
           OR NEW."failedAt" IS DISTINCT FROM OLD."failedAt"
           OR NEW."sanitizedErrorCode" IS DISTINCT FROM OLD."sanitizedErrorCode" THEN
            RAISE EXCEPTION 'processing claim must increment attempts and preserve delivery history'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'PROCESSING' AND NEW."status" = 'QUEUED' THEN
        IF NEW."attemptCount" <> OLD."attemptCount"
           OR NEW."queuedAt" <= OLD."queuedAt"
           OR NEW."failedAt" IS NULL
           OR length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) = 0
           OR NEW."sentAt" IS NOT NULL THEN
            RAISE EXCEPTION 'processing recovery requires a later queue time and reason'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'PROCESSING' AND NEW."status" = 'SENT' THEN
        IF NEW."attemptCount" <> OLD."attemptCount"
           OR NEW."sentAt" IS NULL
           OR NEW."failedAt" IS DISTINCT FROM OLD."failedAt"
           OR NEW."sanitizedErrorCode" IS DISTINCT FROM OLD."sanitizedErrorCode"
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'successful delivery requires sentAt and preserves failure summary'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'PROCESSING' AND NEW."status" = 'FAILED' THEN
        IF NEW."attemptCount" <> OLD."attemptCount"
           OR NEW."sentAt" IS NOT NULL OR NEW."failedAt" IS NULL
           OR length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) = 0
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'permanent failure requires a reason and preserves attempt count'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'SENT' THEN
        IF OLD."attemptCount" = 0 OR NEW."attemptCount" <> OLD."attemptCount" THEN
            RAISE EXCEPTION 'attemptCount must increment before provider dispatch'
                USING ERRCODE = '23514';
        END IF;
        IF NEW."sentAt" IS NULL
           OR NEW."failedAt" IS DISTINCT FROM OLD."failedAt"
           OR NEW."sanitizedErrorCode" IS DISTINCT FROM OLD."sanitizedErrorCode"
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'successful delivery requires sentAt and preserves failure summary'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'QUEUED' AND NEW."status" = 'FAILED' THEN
        IF OLD."attemptCount" = 0 OR NEW."attemptCount" <> OLD."attemptCount"
           OR NEW."sentAt" IS NOT NULL OR NEW."failedAt" IS NULL
           OR length(btrim(coalesce(NEW."sanitizedErrorCode", ''))) = 0
           OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt" THEN
            RAISE EXCEPTION 'permanent failure requires a reason and preserves attempt count'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'invalid NotificationDelivery transition'
        USING ERRCODE = '23514';
END;
$$;
