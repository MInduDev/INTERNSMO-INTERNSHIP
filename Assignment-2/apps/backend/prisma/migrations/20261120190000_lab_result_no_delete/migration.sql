CREATE TRIGGER "LabResult_no_delete"
    BEFORE DELETE ON "LabResult"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
