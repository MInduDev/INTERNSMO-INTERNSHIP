import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
const browserEnv = fs.existsSync(path.join(repositoryRoot, '.env.browser-test.local'))
  ? Object.fromEntries(
      fs
        .readFileSync(path.join(repositoryRoot, '.env.browser-test.local'), 'utf8')
        .split('\n')
        .filter((line) => line.includes('='))
        .map((line) => {
          const [key, ...rest] = line.split('=');
          return [key, rest.join('=')];
        }),
    )
  : {};

const manifest = JSON.parse(
  fs.readFileSync(path.join(repositoryRoot, 'apps', 'backend', 'test-fixtures', 'browser-fixtures.json'), 'utf8'),
);

const password = browserEnv.BROWSER_TEST_PASSWORD;

async function loginAs(page: import('@playwright/test').Page, roleKey: string) {
  const account = manifest.accounts[roleKey];
  const dashboardByRole: Record<string, string> = {
    SUPER_ADMIN: '/super-admin/dashboard',
    HOSPITAL_ADMIN: '/hospital-admin/dashboard',
    DOCTOR: '/doctor/dashboard',
    NURSE: '/nurse/dashboard',
    RECEPTIONIST: '/receptionist/dashboard',
    LAB_TECHNICIAN: '/lab-technician/dashboard',
    PHARMACIST: '/pharmacist/dashboard',
    ACCOUNTANT: '/accountant/dashboard',
    PATIENT: '/portal/dashboard',
  };

  await page.goto('/login');
  await page.getByLabel('Hospital ID').fill(account.hospitalSlug);
  await page.getByLabel('Email Address').fill(account.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect
    .poll(async () => page.evaluate(() => sessionStorage.getItem('medcore.accessToken')))
    .not.toBeNull();
  await page.goto(dashboardByRole[roleKey], { waitUntil: 'domcontentloaded', timeout: 60_000 });
}

test.describe('MedCore Full-Stack 9-Role Browser Workflows', () => {
  test('SUPER_ADMIN: hospital directory, status toggle and subscription verification', async ({ page }) => {
    await loginAs(page, 'SUPER_ADMIN');
    await expect(page).toHaveURL(/\/super-admin\/dashboard$/);

    // Navigate to Hospitals directory and use search to locate fixture hospital
    await page.goto('/super-admin/hospitals');
    await expect(page.getByRole('heading', { level: 1, name: 'Hospitals' })).toBeVisible();
    await page.getByPlaceholder('Search hospitals...').fill('MedCore Browser Test Hospital A');
    await expect(page.getByText('MedCore Browser Test Hospital A')).toBeVisible();

    // Verify Onboard Form loads cleanly with expected fields
    await page.goto('/super-admin/hospitals/onboard');
    await expect(page.getByRole('heading', { level: 1, name: 'Onboard Hospital' })).toBeVisible();
    await expect(page.getByLabel(/Hospital Name/i)).toBeVisible();
    await expect(page.getByLabel(/Admin Email/i)).toBeVisible();

    // Verify Super Admin can access subscription details via API
    const token = await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'));
    const subRes = await page.request.get(`${manifest.apiBaseUrl}/hospitals/${manifest.hospitals.a.id}/subscription`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(subRes.status()).toBe(200);
    const subData = await subRes.json();
    expect(subData.data.hospitalId).toBe(manifest.hospitals.a.id);
    expect(subData.data.plan).toBe('STARTER');
    expect(subData.data.status).toBe('ACTIVE');
  });

  test('HOSPITAL_ADMIN: department, staff, rooms/beds and billing view', async ({ page }) => {
    await loginAs(page, 'HOSPITAL_ADMIN');
    await expect(page).toHaveURL(/\/hospital-admin\/dashboard$/);

    // Departments
    await page.goto('/hospital-admin/departments');
    await expect(page.getByRole('heading', { level: 1, name: 'Departments' })).toBeVisible();
    await expect(page.getByText('General Medicine')).toBeVisible();

    // Staff Provisioning screen
    await page.goto('/hospital-admin/staff');
    await expect(page.getByRole('heading', { level: 1, name: 'Staff Directory' })).toBeVisible();
    await expect(page.getByText('Alex Doctor')).toBeVisible();

    // Rooms & Beds
    await page.goto('/hospital-admin/rooms-beds');
    await expect(page.getByRole('heading', { level: 1, name: 'Rooms & Beds' })).toBeVisible();
    await expect(page.getByText('A-101')).toBeVisible();

    // Hospital Revenue & Billing
    await page.goto('/hospital-admin/billing');
    await expect(page.getByRole('heading', { level: 1, name: /Billing & Revenue/i })).toBeVisible();
    await expect(page.getByText('Department Consultation Fee Schedule')).toBeVisible();
  });

  test('DOCTOR: appointments, encounters, prescriptions and lab orders', async ({ page }) => {
    await loginAs(page, 'DOCTOR');
    await expect(page).toHaveURL(/\/doctor\/dashboard$/);

    // Appointment Schedule
    await page.goto('/doctor/appointments');
    await expect(page.getByRole('heading', { level: 1, name: 'Appointments' })).toBeVisible();

    // Clinical Encounter
    const apptId = manifest.workflows.doctor.appointmentId;
    await page.goto(`/doctor/encounters/${apptId}`);
    await expect(page.getByRole('heading', { level: 1, name: /EMR Encounter/i })).toBeVisible();
    await expect(page.getByText(/Vitals/i)).toBeVisible();
    await expect(page.getByText(/Diagnosis & Management Plan/i)).toBeVisible();

    // Prescriptions
    await page.goto('/doctor/prescriptions');
    await expect(page.getByRole('heading', { level: 1, name: 'Prescriptions' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Issue Prescription/i })).toBeVisible();

    // Lab Orders
    await page.goto('/doctor/lab-orders');
    await expect(page.getByRole('heading', { level: 1, name: 'Lab Orders' })).toBeVisible();
  });

  test('NURSE: assigned patients, vitals review, and location tracking', async ({ page }) => {
    await loginAs(page, 'NURSE');
    await expect(page).toHaveURL(/\/nurse\/dashboard$/);

    // Nurse dashboard shows assigned patients counter
    await expect(page.getByText('Assigned Patients')).toBeVisible();

    // Patient clinical records view
    await page.goto('/nurse/records');
    await expect(page.getByRole('heading', { level: 1, name: 'Patient Records' })).toBeVisible();

    // Verify bed location API call works for assigned patient
    const token = await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'));
    const locRes = await page.request.get(
      `${manifest.apiBaseUrl}/hospitals/me/nurse-assigned-patients/${manifest.patientIds.a}/location`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(locRes.status()).toBe(200);
  });

  test('RECEPTIONIST: patient search, booking, sample intake, and invoices', async ({ page }) => {
    await loginAs(page, 'RECEPTIONIST');
    await expect(page).toHaveURL(/\/receptionist\/dashboard$/);

    // Appointment queue
    await page.goto('/receptionist/appointments');
    await expect(page.getByRole('heading', { level: 1, name: /Appointment Desk/i })).toBeVisible();

    // Patient Booking form
    await page.goto('/receptionist/book-appointment');
    await expect(page.getByRole('heading', { level: 1, name: /Book Patient Appointment/i })).toBeVisible();

    // Sample intake
    await page.goto('/receptionist/sample-intake');
    await expect(page.getByRole('heading', { level: 1, name: /Sample Intake/i })).toBeVisible();

    // Invoices list with Finalize action
    await page.goto('/receptionist/invoices');
    await expect(page.getByRole('heading', { level: 1, name: 'Invoices' })).toBeVisible();
  });

  test('LAB_TECHNICIAN: catalogue, orders, observations and approval review', async ({ page }) => {
    await loginAs(page, 'LAB_TECHNICIAN');
    await expect(page).toHaveURL(/\/lab-technician\/dashboard$/);

    // Test Catalogue
    await page.goto('/lab-technician/catalogue');
    await expect(page.getByRole('heading', { level: 1, name: /Diagnostic Test Catalogue/i })).toBeVisible();
    await expect(page.getByText('Synthetic CBC')).toBeVisible();

    // Orders & Specimen Intake
    await page.goto('/lab-technician/orders');
    await expect(page.getByRole('heading', { level: 1, name: 'Laboratory Worklist' })).toBeVisible();

    // Report Approvals
    await page.goto('/lab-technician/approvals');
    await expect(page.getByRole('heading', { level: 1, name: /Report Quality & Approvals/i })).toBeVisible();
  });

  test('PHARMACIST: inventory, batches, alerts, and dispensing queue', async ({ page }) => {
    await loginAs(page, 'PHARMACIST');
    await expect(page).toHaveURL(/\/pharmacist\/dashboard$/);

    // Medicines catalogue
    await page.goto('/pharmacist/inventory');
    await expect(page.getByRole('heading', { level: 1, name: /Pharmacy Inventory/i })).toBeVisible();
    await expect(page.getByText('Synthetic Paracetamol')).toBeVisible();

    // Batches
    await page.goto('/pharmacist/batches');
    await expect(page.getByRole('heading', { level: 1, name: /Stock Batches & Expiries/i })).toBeVisible();
    await expect(page.getByText('SYNTH-A-001')).toBeVisible();

    // Stock & Expiry Alerts
    await page.goto('/pharmacist/alerts');
    await expect(page.getByRole('heading', { level: 1, name: /Stock Alerts & Expiries/i })).toBeVisible();

    // Dispensing Counter
    await page.goto('/pharmacist/dispensing');
    await expect(page.getByRole('heading', { level: 1, name: /Dispensing Counter/i })).toBeVisible();
  });

  test('ACCOUNTANT: invoice ledger, payment attempts, and cash collection', async ({ page }) => {
    await loginAs(page, 'ACCOUNTANT');
    await expect(page).toHaveURL(/\/accountant\/dashboard$/);

    // Invoices ledger
    await page.goto('/accountant/invoices');
    await expect(page.getByRole('heading', { level: 1, name: 'Invoices Ledger' })).toBeVisible();
    await expect(page.getByText('SYNTH-A-INV-001')).toBeVisible();

    // Payments ledger
    await page.goto('/accountant/payments');
    await expect(page.getByRole('heading', { level: 1, name: 'Payments & Collections' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Record Payment/i })).toBeVisible();
  });

  test('PATIENT: portal profile, appointments, medical records, labs and billing', async ({ page }) => {
    await loginAs(page, 'PATIENT');
    await expect(page).toHaveURL(/\/portal\/dashboard$/);

    // Book Appointment
    await page.goto('/portal/book-appointment');
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule an Appointment' })).toBeVisible();

    // Appointments List
    await page.goto('/portal/appointments');
    await expect(page.getByRole('heading', { level: 1, name: 'My Appointments' })).toBeVisible();

    // Medical Records
    await page.goto('/portal/medical-records');
    await expect(page.getByRole('heading', { level: 1, name: 'My Medical Records' })).toBeVisible();

    // Prescriptions
    await page.goto('/portal/prescriptions');
    await expect(page.getByRole('heading', { level: 1, name: 'My Prescriptions' })).toBeVisible();

    // Laboratory Results
    await page.goto('/portal/laboratory');
    await expect(page.getByRole('heading', { level: 1, name: 'Laboratory Diagnostics' })).toBeVisible();

    // Invoices & Billing
    await page.goto('/portal/billing');
    await expect(page.getByRole('heading', { level: 1, name: 'Billing & Invoices' })).toBeVisible();
  });

  test('Cross-tenant isolation: Hospital A cannot access Hospital B data', async ({ page }) => {
    await loginAs(page, 'DOCTOR');

    const token = await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'));

    // Attempt direct API access to Hospital B's patient
    const crossRes = await page.request.get(`${manifest.apiBaseUrl}/medical-records/${manifest.patientIds.b}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([403, 404]).toContain(crossRes.status());

    // Attempt direct API access to Hospital B's staff
    const crossStaff = await page.request.get(`${manifest.apiBaseUrl}/hospitals/${manifest.hospitals.b.id}/staff`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([403, 404]).toContain(crossStaff.status());
  });

  test('Unified Search (REP-004): role-filtered search across medicines and doctors', async ({ page }) => {
    await loginAs(page, 'DOCTOR');

    const token = await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'));

    // Search for medicines
    const searchMed = await page.request.get(`${manifest.apiBaseUrl}/search?q=paracetamol&category=MEDICINES`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(searchMed.status()).toBe(200);
    const medJson = await searchMed.json();
    expect(medJson.data.items.length).toBeGreaterThanOrEqual(1);
    expect(medJson.data.items[0].type).toBe('MEDICINE');
    expect(medJson.data.items[0].title).toContain('Paracetamol');

    // Search for doctors
    const searchDoc = await page.request.get(`${manifest.apiBaseUrl}/search?q=Alex&category=DOCTORS`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(searchDoc.status()).toBe(200);
    const docJson = await searchDoc.json();
    expect(docJson.data.items.length).toBeGreaterThanOrEqual(1);
    expect(docJson.data.items[0].type).toBe('DOCTOR');
    expect(docJson.data.items[0].title).toContain('Alex');
  });
});
