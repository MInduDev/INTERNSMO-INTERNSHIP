'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { Client } = require('pg');
const dotenv = require('dotenv');

const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
const testEnvPath = path.join(repositoryRoot, '.env.test.local');
const browserEnvPath = path.join(repositoryRoot, '.env.browser-test.local');
const manifestPath = path.join(repositoryRoot, 'apps', 'backend', 'test-fixtures', 'browser-fixtures.json');

function requireTestEnv(name) {
  const value = fs.existsSync(testEnvPath) ? dotenv.parse(fs.readFileSync(testEnvPath))[name] : undefined;
  if (!value) throw new Error(`Missing ${name} in .env.test.local.`);
  return value;
}

function ensureBrowserEnv() {
  if (!fs.existsSync(browserEnvPath)) {
    const password = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(browserEnvPath, `BROWSER_TEST_PASSWORD=${password}\nBROWSER_TEST_BASE_URL=http://localhost:3000\n`, { mode: 0o600 });
  }
  return dotenv.parse(fs.readFileSync(browserEnvPath));
}

async function main() {
  const postgresPassword = requireTestEnv('TEST_POSTGRES_PASSWORD');
  const browserEnv = ensureBrowserEnv();
  const password = browserEnv.BROWSER_TEST_PASSWORD;
  if (!/^[0-9a-f]{64}$/.test(password)) throw new Error('BROWSER_TEST_PASSWORD must be a 64-character hex value.');

  const passwordHash = await bcrypt.hash(password, 12);
  const client = new Client({
    connectionString: `postgresql://medcore_test_user:${encodeURIComponent(postgresPassword)}@127.0.0.1:25432/medcore_test?schema=public`,
  });
  await client.connect();

  const ids = {
    platform: '10000000-0000-4000-8000-000000000001',
    hospitalA: '20000000-0000-4000-8000-000000000001',
    hospitalB: '20000000-0000-4000-8000-000000000002',
  };

  const existingPlatform = await client.query(
    'SELECT "id","slug" FROM "Hospital" WHERE "isPlatformTenant" = true LIMIT 1',
  );
  let platformSlug = 'medcore-browser-test-platform';
  if (existingPlatform.rows.length) {
    ids.platform = existingPlatform.rows[0].id;
    platformSlug = existingPlatform.rows[0].slug;
  }

  const seedActor = await client.query(
    'SELECT "id" FROM "User" WHERE "role" = \'SUPER_ADMIN\' AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1',
  );
  if (!seedActor.rows.length) throw new Error('Isolated test database has no active Super Admin seed actor.');

  const extraDoctors = Array.from({ length: 7 }, (_, index) => ({
    id: `30000000-0000-4000-8000-${String(index + 12).padStart(12, '0')}`,
    hospitalId: ids.hospitalA,
    role: 'DOCTOR',
    email: `doctor-${index + 2}@browser-test.example`,
    firstName: ['Avery', 'Jordan', 'Morgan', 'Taylor', 'Riley', 'Casey', 'Quinn'][index],
    lastName: 'Doctor',
    specialization: ['Cardiology', 'Pediatrics', 'Neurology', 'Orthopedics', 'Dermatology', 'ENT', 'General Surgery'][index],
    approve: false,
  }));
  const extraPatients = Array.from({ length: 29 }, (_, index) => ({
    id: `30000000-0000-4000-8000-${String(index + 19).padStart(12, '0')}`,
    patientId: `60000000-0000-4000-8000-${String(index + 3).padStart(12, '0')}`,
    hospitalId: ids.hospitalA,
    role: 'PATIENT',
    email: `patient-${index + 2}@browser-test.example`,
    firstName: `Patient${String(index + 2).padStart(2, '0')}`,
    lastName: 'Synthetic',
    approve: false,
  }));

  const accounts = [
    { id: '30000000-0000-4000-8000-000000000001', hospitalId: ids.platform, role: 'SUPER_ADMIN', email: 'super-admin@browser-test.example', firstName: 'Browser', lastName: 'SuperAdmin', approve: false },
    { id: '30000000-0000-4000-8000-000000000002', hospitalId: ids.hospitalA, role: 'HOSPITAL_ADMIN', email: 'hospital-admin-a@browser-test.example', firstName: 'HospitalA', lastName: 'Admin', approve: false },
    { id: '30000000-0000-4000-8000-000000000003', hospitalId: ids.hospitalA, role: 'DOCTOR', email: 'doctor-a@browser-test.example', firstName: 'Alex', lastName: 'Doctor', approve: false },
    { id: '30000000-0000-4000-8000-000000000004', hospitalId: ids.hospitalA, role: 'NURSE', email: 'nurse-a@browser-test.example', firstName: 'Nora', lastName: 'Nurse', approve: false },
    { id: '30000000-0000-4000-8000-000000000005', hospitalId: ids.hospitalA, role: 'RECEPTIONIST', email: 'receptionist-a@browser-test.example', firstName: 'Riley', lastName: 'Receptionist', approve: false },
    { id: '30000000-0000-4000-8000-000000000006', hospitalId: ids.hospitalA, role: 'LAB_TECHNICIAN', email: 'lab-technician-a@browser-test.example', firstName: 'Lee', lastName: 'LabTech', approve: true },
    { id: '30000000-0000-4000-8000-000000000007', hospitalId: ids.hospitalA, role: 'PHARMACIST', email: 'pharmacist-a@browser-test.example', firstName: 'Pat', lastName: 'Pharmacist', approve: false },
    { id: '30000000-0000-4000-8000-000000000008', hospitalId: ids.hospitalA, role: 'ACCOUNTANT', email: 'accountant-a@browser-test.example', firstName: 'Ada', lastName: 'Accountant', approve: false },
    { id: '30000000-0000-4000-8000-000000000009', hospitalId: ids.hospitalA, role: 'PATIENT', email: 'patient-a@browser-test.example', firstName: 'Paula', lastName: 'Patient', approve: false },
    { id: '30000000-0000-4000-8000-000000000010', hospitalId: ids.hospitalB, role: 'HOSPITAL_ADMIN', email: 'hospital-admin-b@browser-test.example', firstName: 'HospitalB', lastName: 'Admin', approve: false },
    { id: '30000000-0000-4000-8000-000000000011', hospitalId: ids.hospitalB, role: 'PATIENT', email: 'patient-b@browser-test.example', firstName: 'Peter', lastName: 'PatientB', approve: false },
    ...extraDoctors,
    ...extraPatients,
  ];

  try {
    await client.query(
      `SELECT set_config('app.system_job','on',false),
              set_config('app.actor_user_id',$1,false),
              set_config('app.client_ip','127.0.0.1',false),
              set_config('app.request_id','00000000-0000-4000-8000-000000000000',false)`,
      [seedActor.rows[0].id],
    );
    await client.query('BEGIN');
    if (!existingPlatform.rows.length) {
      await client.query(`
        INSERT INTO "Hospital" ("id","name","slug","timezone","isActive","isPlatformTenant","createdAt","updatedAt")
        VALUES ($1,'MedCore Browser Test Platform','medcore-browser-test-platform','UTC',true,true,NOW(),NOW())
        ON CONFLICT ("id") DO UPDATE SET "name"=EXCLUDED."name","slug"=EXCLUDED."slug","timezone"=EXCLUDED."timezone","isActive"=true,"isPlatformTenant"=EXCLUDED."isPlatformTenant","updatedAt"=NOW()
      `, [ids.platform]);
    }
    await client.query(`
      INSERT INTO "Hospital" ("id","name","slug","timezone","isActive","isPlatformTenant","createdAt","updatedAt")
      VALUES
        ($1,'MedCore Browser Test Hospital A','medcore-browser-test-a','UTC',true,false,NOW(),NOW()),
        ($2,'MedCore Browser Test Hospital B','medcore-browser-test-b','UTC',true,false,NOW(),NOW())
      ON CONFLICT ("id") DO UPDATE SET "name"=EXCLUDED."name","slug"=EXCLUDED."slug","timezone"=EXCLUDED."timezone","isActive"=true,"isPlatformTenant"=false,"updatedAt"=NOW()
    `, [ids.hospitalA, ids.hospitalB]);

    for (const account of accounts) {
      await client.query(`
        INSERT INTO "User" ("id","hospitalId","email","passwordHash","role","firstName","lastName","emailVerifiedAt","canApproveLabReports","isActive","createdAt","updatedAt")
        VALUES ($1,$2,$3,$4,$5::"UserRole",$6,$7,NOW(),$8,true,NOW(),NOW())
        ON CONFLICT ("hospitalId","id") DO UPDATE SET
          "email"=EXCLUDED."email","passwordHash"=EXCLUDED."passwordHash","role"=EXCLUDED."role",
          "firstName"=EXCLUDED."firstName","lastName"=EXCLUDED."lastName","emailVerifiedAt"=NOW(),
          "canApproveLabReports"=EXCLUDED."canApproveLabReports","isActive"=true,"deletedAt"=NULL,"updatedAt"=NOW()
      `, [account.id, account.hospitalId, account.email, passwordHash, account.role, account.firstName, account.lastName, account.approve]);
    }

    await client.query(`
      INSERT INTO "Department" ("id","hospitalId","name","code","description","consultationFee","isActive","createdAt","updatedAt")
      VALUES
        ('40000000-0000-4000-8000-000000000001',$1,'General Medicine','MED-A','Synthetic general medicine department',500,true,NOW(),NOW()),
        ('40000000-0000-4000-8000-000000000002',$2,'General Medicine','MED-B','Synthetic general medicine department',500,true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "name"=EXCLUDED."name","code"=EXCLUDED."code","description"=EXCLUDED."description","consultationFee"=EXCLUDED."consultationFee","isActive"=true,"updatedAt"=NOW()
    `, [ids.hospitalA, ids.hospitalB]);

    await client.query(`
      INSERT INTO "Doctor" ("id","hospitalId","userId","specialization","licenseNumber","isActive","createdAt","updatedAt")
      VALUES
        ('50000000-0000-4000-8000-000000000001',$1,'30000000-0000-4000-8000-000000000003','General Medicine','SYNTH-A-DOCTOR-001',true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "specialization"=EXCLUDED."specialization","licenseNumber"=EXCLUDED."licenseNumber","isActive"=true,"deletedAt"=NULL,"updatedAt"=NOW()
    `, [ids.hospitalA]);

    for (let index = 0; index < extraDoctors.length; index += 1) {
      const account = extraDoctors[index];
      const doctorId = `50000000-0000-4000-8000-${String(index + 2).padStart(12, '0')}`;
      await client.query(`
        INSERT INTO "Doctor" ("id","hospitalId","userId","specialization","licenseNumber","isActive","createdAt","updatedAt")
        VALUES ($1,$2,$3,$4,$5,true,NOW(),NOW())
        ON CONFLICT ("hospitalId","id") DO UPDATE SET "specialization"=EXCLUDED."specialization","licenseNumber"=EXCLUDED."licenseNumber","isActive"=true,"deletedAt"=NULL,"updatedAt"=NOW()
      `, [doctorId, ids.hospitalA, account.id, account.specialization, `SYNTH-A-DOCTOR-${String(index + 2).padStart(3, '0')}`]);
      await client.query(`
        INSERT INTO "DoctorDepartment" ("hospitalId","doctorId","departmentId","createdAt")
        VALUES ($1,$2,'40000000-0000-4000-8000-000000000001',NOW())
        ON CONFLICT ("hospitalId","doctorId","departmentId") DO NOTHING
      `, [ids.hospitalA, doctorId]);
    }

    await client.query(`
      INSERT INTO "DoctorDepartment" ("hospitalId","doctorId","departmentId","createdAt")
      VALUES ($1,'50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',NOW())
      ON CONFLICT ("hospitalId","doctorId","departmentId") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "Patient" ("id","hospitalId","userId","dateOfBirth","sexForReferenceRange","createdAt","updatedAt")
      VALUES
        ('60000000-0000-4000-8000-000000000001',$1,'30000000-0000-4000-8000-000000000009','1990-01-01','NOT_SPECIFIED',NOW(),NOW()),
        ('60000000-0000-4000-8000-000000000002',$2,'30000000-0000-4000-8000-000000000011','1992-02-02','NOT_SPECIFIED',NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "dateOfBirth"=EXCLUDED."dateOfBirth","sexForReferenceRange"=EXCLUDED."sexForReferenceRange","deletedAt"=NULL,"updatedAt"=NOW()
    `, [ids.hospitalA, ids.hospitalB]);

    for (let index = 0; index < extraPatients.length; index += 1) {
      const account = extraPatients[index];
      const year = 1985 + (index % 20);
      const month = (index % 12) + 1;
      const day = (index % 27) + 1;
      await client.query(`
        INSERT INTO "Patient" ("id","hospitalId","userId","dateOfBirth","sexForReferenceRange","createdAt","updatedAt")
        VALUES ($1,$2,$3,$4::date,'NOT_SPECIFIED',NOW(),NOW())
        ON CONFLICT ("hospitalId","id") DO UPDATE SET "dateOfBirth"=EXCLUDED."dateOfBirth","sexForReferenceRange"=EXCLUDED."sexForReferenceRange","deletedAt"=NULL,"updatedAt"=NOW()
      `, [account.patientId, ids.hospitalA, account.id, `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`]);
    }

    await client.query(`
      INSERT INTO "Room" ("id","hospitalId","departmentId","code","name","floorLabel","isActive","createdAt","updatedAt")
      VALUES
        ('70000000-0000-4000-8000-000000000001',$1,'40000000-0000-4000-8000-000000000001','A-101','Synthetic Ward A','A',true,NOW(),NOW()),
        ('70000000-0000-4000-8000-000000000002',$2,'40000000-0000-4000-8000-000000000002','B-101','Synthetic Ward B','B',true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "departmentId"=EXCLUDED."departmentId","code"=EXCLUDED."code","name"=EXCLUDED."name","floorLabel"=EXCLUDED."floorLabel","isActive"=true,"updatedAt"=NOW()
    `, [ids.hospitalA, ids.hospitalB]);

    await client.query(`
      INSERT INTO "Bed" ("id","hospitalId","roomId","label","isActive","createdAt","updatedAt")
      VALUES
        ('80000000-0000-4000-8000-000000000001',$1,'70000000-0000-4000-8000-000000000001','A-01',true,NOW(),NOW()),
        ('80000000-0000-4000-8000-000000000002',$2,'70000000-0000-4000-8000-000000000002','B-01',true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "label"=EXCLUDED."label","isActive"=true,"updatedAt"=NOW()
    `, [ids.hospitalA, ids.hospitalB]);

    await client.query(`
      INSERT INTO "NursePatientAssignment" (
        "id","hospitalId","nurseUserId","patientId","assignedByUserId","startedAt","reason","createdAt","updatedAt"
      ) VALUES (
        '90000000-0000-4000-8000-000000000001',$1,'30000000-0000-4000-8000-000000000004','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',NOW(),'Synthetic browser-test assignment',NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "nurseUserId"=EXCLUDED."nurseUserId","patientId"=EXCLUDED."patientId","endedAt"=NULL,"endedByUserId"=NULL,"endedReason"=NULL,"reason"=EXCLUDED."reason","updatedAt"=NOW()
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "Appointment" (
        "id","hospitalId","doctorId","patientId","departmentId","startAt","endAt","scheduledTimezone","startOffsetMinutes","endOffsetMinutes","status","isEmergency","createdByUserId","statusChangedAt","createdAt","updatedAt"
      ) VALUES (
        '91000000-0000-4000-8000-000000000001',$1,'50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',NOW()+INTERVAL '1 day',NOW()+INTERVAL '1 day 30 minutes','UTC',0,0,'IN_PROGRESS',false,'30000000-0000-4000-8000-000000000003',NOW(),NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "status"='IN_PROGRESS',"isEmergency"=false,"updatedAt"=NOW()
    `, [ids.hospitalA]);

    for (let index = 0; index < 14; index += 1) {
      const patient = extraPatients[index];
      const doctorId = `50000000-0000-4000-8000-${String((index % 8) + 1).padStart(12, '0')}`;
      const appointmentId = `91000000-0000-4000-8000-${String(index + 2).padStart(12, '0')}`;
      const startAt = new Date();
      startAt.setUTCDate(startAt.getUTCDate() - (14 - index));
      startAt.setUTCHours(9 + (index % 6), 0, 0, 0);
      const endAt = new Date(startAt.getTime() + 30 * 60 * 1000);
      const createdAt = new Date(startAt.getTime() - 7 * 24 * 60 * 60 * 1000);
      await client.query(`
        INSERT INTO "Appointment" (
          "id","hospitalId","doctorId","patientId","departmentId","startAt","endAt","scheduledTimezone",
          "startOffsetMinutes","endOffsetMinutes","status","isEmergency","createdByUserId","statusChangedAt","createdAt","updatedAt"
        ) VALUES ($1,$2,$3,$4,'40000000-0000-4000-8000-000000000001',$5,$6,'UTC',0,0,'COMPLETED',false,$7,$6,$8,$8)
        ON CONFLICT ("hospitalId","id") DO NOTHING
      `, [appointmentId, ids.hospitalA, doctorId, patient.patientId, startAt, endAt, '30000000-0000-4000-8000-000000000005', createdAt]);
    }

    const demoCounts = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM "Hospital" WHERE "isPlatformTenant" = false AND "id" IN ($1, $2)) AS hospitals,
        (SELECT COUNT(*)::int FROM "Doctor" WHERE "hospitalId" = $1 AND "isActive" = true AND "deletedAt" IS NULL) AS doctors,
        (SELECT COUNT(*)::int FROM "Patient" WHERE "hospitalId" = $1 AND "deletedAt" IS NULL) AS patients,
        (SELECT COUNT(*)::int FROM "Appointment" WHERE "hospitalId" = $1 AND "deletedAt" IS NULL AND "startAt" >= NOW() - INTERVAL '14 days' AND "startAt" < NOW()) AS recentAppointments
    `, [ids.hospitalA, ids.hospitalB]);
    const verifiedCounts = demoCounts.rows[0];
    if (verifiedCounts.hospitals < 2 || verifiedCounts.doctors < 8 || verifiedCounts.patients < 30 || verifiedCounts.recentappointments < 14) {
      throw new Error('Synthetic seed did not meet the PRD minimums: 2 hospitals, 8 doctors, 30 patients, and 14 days of appointments.');
    }

    await client.query(
      `SELECT set_config('app.actor_user_id',$1,false)`,
      ['30000000-0000-4000-8000-000000000003'],
    );
    await client.query(`
      INSERT INTO "MedicalRecord" ("id","hospitalId","appointmentId","createdByDoctorId","createdAt")
      VALUES ('92000000-0000-4000-8000-000000000001',$1,'91000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',NOW())
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "MedicalRecordEntry" (
        "id","hospitalId","medicalRecordId","authoredByUserId","entryType","capturedAt","systolicMmHg","diastolicMmHg","pulseBpm","temperatureC","spo2Percent","heightCm","weightKg","createdAt"
      ) VALUES (
        '92100000-0000-4000-8000-000000000001',$1,'92000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000004','VITALS',NOW(),118,76,72,36.8,98,175,70,NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "Medicine" ("id","hospitalId","name","searchName","form","strength","stockUnit","reorderLevel","isActive","createdAt","updatedAt")
      VALUES ('93000000-0000-4000-8000-000000000001',$1,'Synthetic Paracetamol','synthetic paracetamol','TABLET','500 mg','tablet',10,true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "name"=EXCLUDED."name","searchName"=EXCLUDED."searchName","strength"=EXCLUDED."strength","isActive"=true,"updatedAt"=NOW()
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "MedicineBatch" (
        "id","hospitalId","medicineId","batchNumber","manufacturedOn","expiresOn","firstReceivedAt","quantityOnHand","quantityQuarantined","unitCost","mrp","createdAt","updatedAt"
      ) VALUES (
        '93100000-0000-4000-8000-000000000001',$1,'93000000-0000-4000-8000-000000000001','SYNTH-A-001',CURRENT_DATE-INTERVAL '30 days',CURRENT_DATE+INTERVAL '365 days',NOW(),0,0,1.25,2.50,NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(
      `SELECT set_config('app.actor_user_id',$1,false), set_config('app.client_ip','127.0.0.1',false)`,
      ['30000000-0000-4000-8000-000000000007'],
    );
    await client.query(`
      INSERT INTO "InventoryMovement" (
        "id","hospitalId","batchId","actorUserId","movementType","availableDelta","quarantinedDelta","reason","idempotencyKey","occurredAt","createdAt"
      ) VALUES (
        '93200000-0000-4000-8000-000000000001',$1,'93100000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000007','RECEIPT',100,0,'Synthetic browser-test stock receipt','SYNTH-A-RECEIPT-001',NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "Prescription" (
        "id","hospitalId","medicalRecordId","appointmentId","patientId","doctorId","status","signedAt","createdAt","updatedAt"
      ) VALUES (
        '94000000-0000-4000-8000-000000000001',$1,'92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','SIGNED',NOW(),NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "status"='SIGNED',"signedAt"=NOW(),"updatedAt"=NOW()
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "PrescriptionItem" (
        "id","hospitalId","prescriptionId","appointmentId","patientId","medicineId","lineNumber","dosage","frequency","durationDays","specialInstructions","quantity","quantityUnit","routeOfAdministration","refillsRemaining","createdAt"
      ) VALUES (
        '94100000-0000-4000-8000-000000000001',$1,'94000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001',1,'500 mg','Every 6 hours',3,'Synthetic test prescription',10,'tablet','Oral',0,NOW()
      )
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "dosage"=EXCLUDED."dosage","frequency"=EXCLUDED."frequency","durationDays"=3,"quantity"=10
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "MedicationAdministration" (
        "id","hospitalId","prescriptionId","prescriptionItemId","patientId","nurseUserId","status","occurredAt","idempotencyKey","createdAt"
      ) VALUES (
        '94200000-0000-4000-8000-000000000001',$1,'94000000-0000-4000-8000-000000000001','94100000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000004','GIVEN',NOW(),'SYNTH-MED-ADMIN-A-001',NOW()
      )
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "status"='GIVEN',"occurredAt"=NOW(),"nurseUserId"=EXCLUDED."nurseUserId"
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "LabTest" ("id","hospitalId","code","name","testType","price","isActive","createdAt","updatedAt")
      VALUES ('95000000-0000-4000-8000-000000000001',$1,'SYNTH-CBC','Synthetic CBC','Blood',750,true,NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO UPDATE SET "code"=EXCLUDED."code","name"=EXCLUDED."name","price"=750,"isActive"=true,"updatedAt"=NOW()
    `, [ids.hospitalA]);

    const labOrderInsert = await client.query(`
      INSERT INTO "LabOrder" (
        "id","hospitalId","medicalRecordId","appointmentId","patientId","orderedByUserId","sampleIdentifier","status","sampleCollectedAt","sampleCollectedByUserId","createdAt","updatedAt"
      ) VALUES (
        '95100000-0000-4000-8000-000000000001',$1,'92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003',NULL,'ORDERED',NULL,NULL,NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
      RETURNING "id"
    `, [ids.hospitalA]);

    if (labOrderInsert.rows.length) {
      await client.query(
        `SELECT set_config('app.actor_user_id',$1,false), set_config('app.client_ip','127.0.0.1',false)`,
        ['30000000-0000-4000-8000-000000000006'],
      );
      await client.query(`
        UPDATE "LabOrder"
        SET "sampleIdentifier"='SYNTH-SAMPLE-A-001',"status"='SAMPLE_COLLECTED',"sampleCollectedAt"=NOW(),"sampleCollectedByUserId"='30000000-0000-4000-8000-000000000006',"updatedAt"=NOW()
        WHERE "hospitalId"=$1 AND "id"='95100000-0000-4000-8000-000000000001'
      `, [ids.hospitalA]);
    }

    await client.query(`
      INSERT INTO "LabOrderTest" ("id","hospitalId","labOrderId","labTestId","appointmentId","patientId","lineNumber","status","createdAt","updatedAt")
      VALUES ('95200000-0000-4000-8000-000000000001',$1,'95100000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',1,'PENDING',NOW(),NOW())
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      UPDATE "LabOrderTest"
      SET "status"='PROCESSING',"updatedAt"=NOW()
      WHERE "hospitalId"=$1 AND "id"='95200000-0000-4000-8000-000000000001'
    `, [ids.hospitalA]);

    const labResultExists = await client.query(
      `SELECT 1 FROM "LabResult" WHERE "hospitalId"=$1 AND "id"='95300000-0000-4000-8000-000000000001'`,
      [ids.hospitalA],
    );
    if (!labResultExists.rows.length) {
      await client.query(`
        INSERT INTO "LabResult" (
          "id","hospitalId","orderTestId","labTestId","revision","status","uploadedByUserId","submittedAt","encryptionKeyVersion","createdAt","updatedAt"
        ) VALUES (
          '95300000-0000-4000-8000-000000000001',$1,'95200000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001',1,'SUBMITTED','30000000-0000-4000-8000-000000000006',NOW(),1,NOW(),NOW()
        )
      `, [ids.hospitalA]);
    }

    await client.query(`
      INSERT INTO "LabResultObservation" (
        "id","hospitalId","labResultId","labTestId","analyteCode","analyteName","valueNumeric","unit","flag","createdAt"
      ) VALUES (
        '95400000-0000-4000-8000-000000000001',$1,'95300000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','WBC','White blood cell count',7.2,'10^9/L','NORMAL',NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    await client.query(`
      UPDATE "LabOrder"
      SET "status"='RESULTS_UPLOADED',"updatedAt"=NOW()
      WHERE "hospitalId"=$1 AND "id"='95100000-0000-4000-8000-000000000001' AND "status"='PROCESSING'
    `, [ids.hospitalA]);

    await client.query(`
      INSERT INTO "Invoice" (
        "id","hospitalId","appointmentId","patientId","invoiceNumber","status","currencyCode","subtotal","discountAmount","taxAmount","totalAmount","createdAt","updatedAt"
      ) VALUES (
        '96000000-0000-4000-8000-000000000001',$1,'91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','SYNTH-A-INV-001','DRAFT','INR',1250,0,0,1250,NOW(),NOW()
      )
      ON CONFLICT ("hospitalId","id") DO NOTHING
    `, [ids.hospitalA]);

    const invoiceItemCount = await client.query(
      `SELECT COUNT(*)::int AS "count" FROM "InvoiceItem" WHERE "hospitalId"=$1 AND "invoiceId"='96000000-0000-4000-8000-000000000001'`,
      [ids.hospitalA],
    );
    if (Number(invoiceItemCount.rows[0].count) === 0) {
      await client.query(`
        INSERT INTO "InvoiceItem" (
          "id","hospitalId","invoiceId","appointmentId","patientId","sourceKey","category","description","quantity","unitPrice","lineTotal","labOrderTestId","prescriptionItemId","createdAt"
        ) VALUES (
          '96100000-0000-4000-8000-000000000001',$1,'96000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','SYNTH-A-CONSULTATION','CONSULTATION','Synthetic consultation',1,500,500,NULL,NULL,NOW()),
          ('96100000-0000-4000-8000-000000000002',$1,'96000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','SYNTH-A-LAB','LAB','Synthetic CBC',1,750,750,'95200000-0000-4000-8000-000000000001',NULL,NOW())
      `, [ids.hospitalA]);
    }

    await client.query(
      `SELECT set_config('app.actor_user_id',$1,false), set_config('app.client_ip','127.0.0.1',false)`,
      ['30000000-0000-4000-8000-000000000008'],
    );
    await client.query(`
      UPDATE "Invoice"
      SET "status"='FINALIZED',"finalizedAt"=NOW(),"finalizedByUserId"='30000000-0000-4000-8000-000000000008',"updatedAt"=NOW()
      WHERE "hospitalId"=$1 AND "id"='96000000-0000-4000-8000-000000000001' AND "status"='DRAFT'
    `, [ids.hospitalA]);

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }

  const manifest = {
    baseUrl: browserEnv.BROWSER_TEST_BASE_URL || 'http://localhost:3100',
    apiBaseUrl: 'http://127.0.0.1:3101/api/v1',
    providerMode: 'test-mock',
    workflows: {
      nurse: {
        assignmentId: '90000000-0000-4000-8000-000000000001',
        vitalsEntryId: '92100000-0000-4000-8000-000000000001',
        medicationAdministrationId: '94200000-0000-4000-8000-000000000001',
        prescriptionItemId: '94100000-0000-4000-8000-000000000001',
      },
      receptionist: { appointmentId: '91000000-0000-4000-8000-000000000001' },
      doctor: {
        appointmentId: '91000000-0000-4000-8000-000000000001',
        medicalRecordId: '92000000-0000-4000-8000-000000000001',
        prescriptionId: '94000000-0000-4000-8000-000000000001',
        labOrderId: '95100000-0000-4000-8000-000000000001',
      },
      lab: {
        testId: '95000000-0000-4000-8000-000000000001',
        orderId: '95100000-0000-4000-8000-000000000001',
        orderTestId: '95200000-0000-4000-8000-000000000001',
        resultId: '95300000-0000-4000-8000-000000000001',
      },
      pharmacy: {
        medicineId: '93000000-0000-4000-8000-000000000001',
        batchId: '93100000-0000-4000-8000-000000000001',
        prescriptionItemId: '94100000-0000-4000-8000-000000000001',
      },
      accounting: { invoiceId: '96000000-0000-4000-8000-000000000001' },
      negativeAccess: {
        crossHospitalPatientId: '60000000-0000-4000-8000-000000000002',
        crossHospitalAdminId: '30000000-0000-4000-8000-000000000010',
      },
    },
    hospitals: {
      platform: { id: ids.platform, slug: platformSlug },
      a: { id: ids.hospitalA, slug: 'medcore-browser-test-a' },
      b: { id: ids.hospitalB, slug: 'medcore-browser-test-b' },
    },
    accounts: accounts.reduce((map, account) => {
      const key = account.role + (account.hospitalId === ids.hospitalB ? '_B' : '');
      if (!map[key]) map[key] = {
        id: account.id,
        hospitalId: account.hospitalId,
        hospitalSlug: account.hospitalId === ids.platform ? platformSlug : account.hospitalId === ids.hospitalA ? 'medcore-browser-test-a' : 'medcore-browser-test-b',
        role: account.role,
        email: account.email,
        canApproveLabReports: account.approve,
      };
      return map;
    }, {}),
    patientIds: {
      a: '60000000-0000-4000-8000-000000000001',
      b: '60000000-0000-4000-8000-000000000002',
    },
  };
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  console.log('Seeded synthetic two-hospital fixtures in the isolated medcore_test database.');
  console.log('Browser credentials are stored only in ignored .env.browser-test.local.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
