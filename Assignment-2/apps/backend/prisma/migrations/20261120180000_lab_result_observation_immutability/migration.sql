CREATE TRIGGER "LabResultObservation_immutable"
    BEFORE UPDATE OR DELETE ON "LabResultObservation"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();

CREATE TRIGGER "LabReportAttachment_immutable"
    BEFORE UPDATE OR DELETE ON "LabReportAttachment"
    FOR EACH ROW EXECUTE FUNCTION "medcore_reject_immutable_change"();
