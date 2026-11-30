import { BadRequestException } from '@nestjs/common';
import { MedicalEntryType } from '@prisma/client';

export type ClinicalPayload = Record<string, unknown>;

const text = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;

function exactKeys(payload: ClinicalPayload, required: string[], optional: string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => key in payload) && Object.keys(payload).every((key) => allowed.has(key));
}

function validDiagnosisList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.length <= 20 && value.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const diagnosis = item as Record<string, unknown>;
    return exactKeys(diagnosis, ['name'], ['icd10Code'])
      && text(diagnosis.name, 300)
      && (diagnosis.icd10Code === undefined || (typeof diagnosis.icd10Code === 'string' && /^[A-Z][0-9][A-Z0-9](?:\.[A-Z0-9]{1,4})?$/.test(diagnosis.icd10Code)));
  });
}

export function validateClinicalPayload(type: MedicalEntryType, value: unknown): ClinicalPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException({ code: 'INVALID_CLINICAL_PAYLOAD', message: 'Clinical payload must be an object' });
  }
  const payload = value as ClinicalPayload;
  let valid = false;
  switch (type) {
    case MedicalEntryType.CHIEF_COMPLAINT:
    case MedicalEntryType.GENERAL_NOTE:
      valid = exactKeys(payload, ['text']) && text(payload.text, 5000);
      break;
    case MedicalEntryType.SYMPTOMS:
      valid = exactKeys(payload, ['items']) && Array.isArray(payload.items) && payload.items.length > 0
        && payload.items.length <= 50 && payload.items.every((item) => text(item, 300));
      break;
    case MedicalEntryType.DIFFERENTIAL_DIAGNOSIS:
    case MedicalEntryType.CONFIRMED_DIAGNOSIS:
      valid = exactKeys(payload, ['diagnoses']) && validDiagnosisList(payload.diagnoses);
      break;
    case MedicalEntryType.TREATMENT_PLAN:
      valid = exactKeys(payload, ['plan'], ['instructions'])
        && text(payload.plan, 5000) && (payload.instructions === undefined || text(payload.instructions, 5000));
      break;
    case MedicalEntryType.ALLERGY:
      valid = exactKeys(payload, ['substance'], ['reaction', 'severity', 'notes'])
        && text(payload.substance, 300)
        && (payload.reaction === undefined || text(payload.reaction, 1000))
        && (payload.severity === undefined || ['UNKNOWN', 'MILD', 'MODERATE', 'SEVERE'].includes(String(payload.severity)))
        && (payload.notes === undefined || text(payload.notes, 2000));
      break;
    case MedicalEntryType.MEDICATION_HISTORY:
      valid = exactKeys(payload, ['kind', 'drug', 'reaction'], ['severity', 'occurredAt', 'outcome'])
        && payload.kind === 'ADVERSE_DRUG_REACTION'
        && text(payload.drug, 300) && text(payload.reaction, 1000)
        && (payload.severity === undefined || ['UNKNOWN', 'MILD', 'MODERATE', 'SEVERE'].includes(String(payload.severity)))
        && (payload.occurredAt === undefined || (typeof payload.occurredAt === 'string' && !Number.isNaN(Date.parse(payload.occurredAt))))
        && (payload.outcome === undefined || text(payload.outcome, 2000));
      break;
    case MedicalEntryType.VACCINATION:
      valid = exactKeys(payload, ['vaccinatedAt', 'vaccineName', 'batchNumber'], ['nextDueDate'])
        && (typeof payload.vaccinatedAt === 'string' && !Number.isNaN(Date.parse(payload.vaccinatedAt)))
        && text(payload.vaccineName, 300) && text(payload.batchNumber, 100)
        && (payload.nextDueDate === undefined || (typeof payload.nextDueDate === 'string' && !Number.isNaN(Date.parse(payload.nextDueDate))));
      break;
    case MedicalEntryType.FAMILY_HISTORY:
      valid = exactKeys(payload, ['diabetes', 'hypertension', 'cancer', 'cardiac'])
        && ['diabetes', 'hypertension', 'cancer', 'cardiac'].every((key) => typeof payload[key] === 'boolean');
      break;
    case MedicalEntryType.VITALS:
      break;
  }
  if (!valid) {
    throw new BadRequestException({ code: 'INVALID_CLINICAL_PAYLOAD', message: `Payload does not match ${type}` });
  }
  return payload;
}

export interface ClinicalVitals {
  systolicMmHg?: number;
  diastolicMmHg?: number;
  pulseBpm?: number;
  temperatureC?: number;
  spo2Percent?: number;
  heightCm?: number;
  weightKg?: number;
}

export function validateVitals(value: unknown): ClinicalVitals {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException({ code: 'INVALID_VITALS', message: 'Vitals must be an object' });
  }
  const vitals = value as Record<string, unknown>;
  const bounds: Record<keyof ClinicalVitals, [number, number]> = {
    systolicMmHg: [40, 300],
    diastolicMmHg: [20, 200],
    pulseBpm: [20, 300],
    temperatureC: [25, 45],
    spo2Percent: [0, 100],
    heightCm: [20, 250],
    weightKg: [0.1, 500],
  };
  if (Object.keys(vitals).length === 0 || Object.keys(vitals).some((key) => !(key in bounds))) {
    throw new BadRequestException({ code: 'INVALID_VITALS', message: 'Provide supported vital measurements; BMI is calculated by the server' });
  }
  for (const [key, measurement] of Object.entries(vitals)) {
    if (typeof measurement !== 'number' || !Number.isFinite(measurement)) {
      throw new BadRequestException({ code: 'INVALID_VITALS', message: `${key} must be a finite number` });
    }
    const [minimum, maximum] = bounds[key as keyof ClinicalVitals];
    if (measurement < minimum || measurement > maximum || (key === 'pulseBpm' && !Number.isInteger(measurement))) {
      throw new BadRequestException({ code: 'INVALID_VITALS', message: `${key} is outside the supported clinical range` });
    }
  }
  if (typeof vitals.systolicMmHg === 'number' && typeof vitals.diastolicMmHg === 'number' && vitals.systolicMmHg <= vitals.diastolicMmHg) {
    throw new BadRequestException({ code: 'INVALID_VITALS', message: 'Systolic blood pressure must exceed diastolic pressure' });
  }
  return vitals as ClinicalVitals;
}
