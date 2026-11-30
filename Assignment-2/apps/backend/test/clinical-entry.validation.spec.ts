import { MedicalEntryType } from '@prisma/client';
import { validateClinicalPayload, validateVitals } from '../src/modules/medical-records/clinical-entry.validation';

describe('clinical entry validation', () => {
  it('accepts supported clinical structures and optional ICD-10 diagnosis codes', () => {
    expect(validateClinicalPayload(MedicalEntryType.CONFIRMED_DIAGNOSIS, {
      diagnoses: [{ name: 'Essential hypertension', icd10Code: 'I10' }],
    })).toEqual({ diagnoses: [{ name: 'Essential hypertension', icd10Code: 'I10' }] });
    expect(validateClinicalPayload(MedicalEntryType.MEDICATION_HISTORY, {
      kind: 'ADVERSE_DRUG_REACTION', drug: 'Example medicine', reaction: 'Rash', severity: 'MODERATE',
    }).kind).toBe('ADVERSE_DRUG_REACTION');
    expect(validateClinicalPayload(MedicalEntryType.FAMILY_HISTORY, {
      diabetes: true, hypertension: false, cancer: false, cardiac: true,
    }).cardiac).toBe(true);
  });

  it('rejects malformed or unknown clinical fields rather than dropping history data', () => {
    expect(() => validateClinicalPayload(MedicalEntryType.FAMILY_HISTORY, {
      diabetes: true, hypertension: false, cancer: false, cardiac: false, other: 'unknown',
    })).toThrow();
    expect(() => validateClinicalPayload(MedicalEntryType.CONFIRMED_DIAGNOSIS, {
      diagnoses: [{ name: 'Diagnosis', icd10Code: 'invalid' }],
    })).toThrow();
    expect(() => validateClinicalPayload(MedicalEntryType.VACCINATION, {
      vaccinatedAt: 'not-a-date', vaccineName: 'Example vaccine', batchNumber: 'batch-1',
    })).toThrow();
  });

  it('validates vital ranges and calculates BMI only from height and weight inputs', () => {
    expect(validateVitals({ heightCm: 170, weightKg: 70 })).toEqual({ heightCm: 170, weightKg: 70 });
    expect(() => validateVitals({ heightCm: 170, weightKg: 70, bmi: 24.22 })).toThrow();
    expect(() => validateVitals({ pulseBpm: 10 })).toThrow();
    expect(() => validateVitals({ systolicMmHg: 80, diastolicMmHg: 90 })).toThrow();
    expect(() => validateVitals({ temperatureC: Number.NaN })).toThrow();
  });
});
