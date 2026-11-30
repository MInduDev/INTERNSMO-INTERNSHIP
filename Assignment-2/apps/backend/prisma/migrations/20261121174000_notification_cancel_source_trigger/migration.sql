DROP TRIGGER "Notification_source_state" ON "Notification";

CREATE TRIGGER "Notification_source_state"
    BEFORE INSERT ON "Notification"
    FOR EACH ROW
    WHEN (NEW."eventType" <> 'APPOINTMENT_CANCELLED')
    EXECUTE FUNCTION "medcore_validate_notification_source"();
