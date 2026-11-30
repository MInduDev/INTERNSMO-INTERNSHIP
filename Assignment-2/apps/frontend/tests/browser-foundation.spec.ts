import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
const browserEnv = fs.existsSync(path.join(repositoryRoot, '.env.browser-test.local'))
  ? Object.fromEntries(fs.readFileSync(path.join(repositoryRoot, '.env.browser-test.local'), 'utf8')
      .split('\n').filter((line) => line.includes('=')).map((line) => {
        const [key, ...rest] = line.split('=');
        return [key, rest.join('=')];
      }))
  : {};
const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'apps', 'backend', 'test-fixtures', 'browser-fixtures.json'), 'utf8'));

const password = browserEnv.BROWSER_TEST_PASSWORD;

const captureByTest = new WeakMap<object, { consoleErrors: string[]; failedRequests: string[] }>();

test.beforeEach(async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`Page error: ${error.message}`));
  page.on('requestfailed', (request) => failedRequests.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText ?? 'failed'}`));
  captureByTest.set(testInfo, { consoleErrors, failedRequests });
});

test.afterEach(async ({}, testInfo) => {
  const capture = captureByTest.get(testInfo);
  if (capture?.consoleErrors.length) {
    await testInfo.attach('console-errors', { body: Buffer.from(capture.consoleErrors.join('\n')), contentType: 'text/plain' });
  }
  if (capture?.failedRequests.length) {
    await testInfo.attach('failed-network-requests', { body: Buffer.from(capture.failedRequests.join('\n')), contentType: 'text/plain' });
  }
});

async function login(page: import('@playwright/test').Page, roleKey: string) {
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

const roleCases = [
  ['SUPER_ADMIN', '/super-admin/dashboard'],
  ['HOSPITAL_ADMIN', '/hospital-admin/dashboard'],
  ['DOCTOR', '/doctor/dashboard'],
  ['NURSE', '/nurse/dashboard'],
  ['RECEPTIONIST', '/receptionist/dashboard'],
  ['LAB_TECHNICIAN', '/lab-technician/dashboard'],
  ['PHARMACIST', '/pharmacist/dashboard'],
  ['ACCOUNTANT', '/accountant/dashboard'],
  ['PATIENT', '/portal/dashboard'],
] as const;

test('application startup and login page are reachable', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
  await expect(page.getByLabel('Hospital ID')).toBeVisible();
});

for (const [role, dashboard] of roleCases) {
  test(`${role} authenticates and reaches its dashboard`, async ({ page }) => {
    await login(page, role);
    await expect(page).toHaveURL(new RegExp(`${dashboard}$`));
    await expect(page.getByRole('navigation')).toBeVisible();
    if (role === 'NURSE') {
      await expect(page.getByRole('link', { name: 'Patient Records', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Appointments' })).toHaveCount(0);
    }

    if (role === 'DOCTOR') {
      await page.reload();
      await expect(page).toHaveURL(/\/doctor\/dashboard$/);
      await expect(page.getByRole('navigation')).toBeVisible();
    }

    if (role === 'ACCOUNTANT') {
      await page.goto('/doctor/dashboard');
      await expect(page).toHaveURL(/\/accountant\/dashboard$/);
    }

    if (role === 'HOSPITAL_ADMIN') {
      const token = await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'));
      const response = await page.request.post(`${manifest.apiBaseUrl}/hospitals/${manifest.hospitals.b.id}/staff`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          email: 'cross-tenant-probe@browser-test.example',
          firstName: 'Cross',
          lastName: 'Tenant',
          role: 'DOCTOR',
        },
      });
      expect([403, 404]).toContain(response.status());

      await page.getByRole('button', { name: 'Sign Out' }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect(await page.evaluate(() => sessionStorage.getItem('medcore.accessToken'))).toBeNull();
    }
  });
}
