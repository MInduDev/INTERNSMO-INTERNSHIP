'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');

const backendRoot = path.resolve(__dirname, '..');
const repositoryRoot = path.resolve(backendRoot, '..', '..');
const localEnvPath = path.join(repositoryRoot, '.env.test.local');
const isGitHubActions = process.env.GITHUB_ACTIONS === 'true';
const commandName = process.argv[2];
function e2eSuiteCommand(file) {
  return ['jest/bin/jest.js', '--config', './test/jest-e2e.json', '--runInBand', `test/${file}.e2e-spec.ts`];
}

const commands = {
  'prisma:validate': ['prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'],
  'prisma:migrate:status': ['prisma/build/index.js', 'migrate', 'status', '--schema', 'prisma/schema.prisma'],
  'prisma:migrate:deploy': ['prisma/build/index.js', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'],
  'test:e2e': ['jest/bin/jest.js', '--config', './test/jest-e2e.json', '--runInBand'],
  'test:e2e:appointments': e2eSuiteCommand('appointments'),
  'test:e2e:backend': e2eSuiteCommand('backend'),
  'test:e2e:bed-assignments': e2eSuiteCommand('bed-assignments'),
  'test:e2e:billing': e2eSuiteCommand('billing'),
  'test:e2e:clinical-modules': e2eSuiteCommand('clinical-modules'),
  'test:e2e:hospitals': e2eSuiteCommand('hospitals'),
  'test:e2e:laboratory': e2eSuiteCommand('laboratory'),
  'test:e2e:notifications': e2eSuiteCommand('notifications'),
  'test:e2e:payments': e2eSuiteCommand('payments'),
  'test:e2e:pharmacy': e2eSuiteCommand('pharmacy'),
  'test:e2e:phase2': e2eSuiteCommand('phase2-nurse-receptionist'),
};

function fail(message) {
  console.error(`[isolated-test] ${message}`);
  process.exit(1);
}

function requireValue(values, key) {
  if (typeof values[key] !== 'string' || !values[key]) fail(`Required test setting ${key} is missing.`);
  return values[key];
}

function parseUrl(value, label) {
  try {
    return new URL(value);
  } catch {
    fail(`${label} is not a valid URL.`);
  }
}

function assertDatabaseTarget(value, expected) {
  const url = parseUrl(value, 'DATABASE_URL');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== expected.port
    || url.pathname !== `/${expected.database}`
    || decodeURIComponent(url.username) !== expected.username
    || url.searchParams.get('schema') !== 'public'
  ) {
    fail(`DATABASE_URL must target the isolated ${expected.database} database at 127.0.0.1:${expected.port}.`);
  }
  if (expected.passwordRequired && !url.password) fail('DATABASE_URL must contain the isolated test credential.');
}

function assertRedisTarget(value, expected) {
  const url = parseUrl(value, 'REDIS_URL');
  if (
    url.protocol !== 'redis:'
    || url.hostname !== '127.0.0.1'
    || url.port !== expected.port
    || url.pathname !== '/0'
    || (expected.username !== undefined && decodeURIComponent(url.username) !== expected.username)
  ) {
    fail(`REDIS_URL must target the isolated Redis instance at 127.0.0.1:${expected.port}/0.`);
  }
  if (expected.passwordRequired && !url.password) fail('REDIS_URL must contain the isolated test credential.');
  if (!expected.passwordRequired && url.password) fail('The CI Redis target must not use an unexpected credential.');
}

function inspectLocalContainer(name, service, volumeName, containerPort, hostPort) {
  const result = spawnSync('docker', ['inspect', name], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) fail(`Required isolated container ${name} is unavailable.`);

  let container;
  try {
    [container] = JSON.parse(result.stdout);
  } catch {
    fail(`Could not verify isolated container ${name}.`);
  }
  const labels = container.Config.Labels ?? {};
  if (
    labels['com.docker.compose.project'] !== 'medcore-test'
    || labels['com.docker.compose.service'] !== service
    || container.State.Status !== 'running'
    || container.State.Health?.Status !== 'healthy'
  ) {
    fail(`Container ${name} is not the healthy ${service} service in project medcore-test.`);
  }

  const hasVolume = container.Mounts.some((mount) => mount.Type === 'volume' && mount.Name === volumeName);
  const bindings = container.NetworkSettings.Ports[`${containerPort}/tcp`] ?? [];
  const hasBinding = bindings.some((binding) => binding.HostIp === '127.0.0.1' && binding.HostPort === String(hostPort));
  if (!hasVolume || !hasBinding) fail(`Container ${name} does not match the isolated volume and port configuration.`);
}

if (!commands[commandName]) {
  fail(`Choose one of: ${Object.keys(commands).join(', ')}.`);
}

let databaseUrl;
let redisUrl;
let accessSecret;
let refreshSecret;

if (isGitHubActions) {
  if (process.env.CI !== 'true') fail('GitHub Actions must provide CI=true.');
  databaseUrl = requireValue(process.env, 'DATABASE_URL');
  redisUrl = requireValue(process.env, 'REDIS_URL');
  accessSecret = requireValue(process.env, 'JWT_ACCESS_SECRET');
  refreshSecret = requireValue(process.env, 'JWT_REFRESH_SECRET');
  assertDatabaseTarget(databaseUrl, { database: 'medcore_ci', port: '5432', username: 'ci', passwordRequired: true });
  assertRedisTarget(redisUrl, { port: '6379', passwordRequired: false });
} else {
  if (!fs.existsSync(localEnvPath)) fail('Run npm run test:env:init to create ignored test-only credentials.');
  let localValues;
  try {
    localValues = dotenv.parse(fs.readFileSync(localEnvPath));
  } catch {
    fail('Could not read .env.test.local.');
  }

  const postgresPassword = requireValue(localValues, 'TEST_POSTGRES_PASSWORD');
  const redisPassword = requireValue(localValues, 'TEST_REDIS_PASSWORD');
  accessSecret = requireValue(localValues, 'TEST_JWT_ACCESS_SECRET');
  refreshSecret = requireValue(localValues, 'TEST_JWT_REFRESH_SECRET');
  if ([postgresPassword, redisPassword, accessSecret, refreshSecret].some((value) => !/^[0-9a-f]{64}$/.test(value))) {
    fail('Local test credentials must be generated by npm run test:env:init.');
  }
  if (new Set([postgresPassword, redisPassword, accessSecret, refreshSecret]).size !== 4) {
    fail('Local test credentials must all be unique.');
  }
  databaseUrl = `postgresql://medcore_test_user:${encodeURIComponent(postgresPassword)}@127.0.0.1:25432/medcore_test?schema=public`;
  redisUrl = `redis://default:${encodeURIComponent(redisPassword)}@127.0.0.1:26379/0`;
  assertDatabaseTarget(databaseUrl, { database: 'medcore_test', port: '25432', username: 'medcore_test_user', passwordRequired: true });
  assertRedisTarget(redisUrl, { port: '26379', username: 'default', passwordRequired: true });
}

if (!/^(?:[a-fA-F0-9]{2}){32,}$/.test(accessSecret)
  || !/^(?:[a-fA-F0-9]{2}){32,}$/.test(refreshSecret)
  || accessSecret === refreshSecret) {
  fail('Isolated JWT secrets must be distinct hexadecimal values representing at least 32 bytes.');
}

Object.assign(process.env, {
  DATABASE_URL: databaseUrl,
  REDIS_URL: redisUrl,
  JWT_ACCESS_SECRET: accessSecret,
  JWT_REFRESH_SECRET: refreshSecret,
  NODE_ENV: 'test',
  TRUST_PROXY_HOPS: '0',
  CLINICAL_ENCRYPTION_KEY: 'MedCore-E2E-only-key-never-use-for-real-data',
  CLINICAL_ENCRYPTION_KEY_VERSION: '1',
  SMTP_HOST: 'mailpit',
  SMTP_FROM_EMAIL: 'noreply@example.test',
  WEB_APP_URL: 'http://127.0.0.1:3000',
});

if (!isGitHubActions && commandName !== 'prisma:validate') {
  inspectLocalContainer('medcore-test-postgres-1', 'postgres', 'medcore_test_postgres_data', 5432, 25432);
  inspectLocalContainer('medcore-test-redis-1', 'redis', 'medcore_test_redis_data', 6379, 26379);
}

if (!isGitHubActions) {
  console.log(`Verified isolated target: ${new URL(databaseUrl).pathname.slice(1)} at 127.0.0.1:${new URL(databaseUrl).port}; Redis at 127.0.0.1:${new URL(redisUrl).port}.`);
} else {
  console.log('Verified GitHub Actions ephemeral targets: medcore_ci and job-scoped Redis.');
}

if (commandName.startsWith('test:e2e')) {
  const migrationStatus = spawnSync(process.execPath, [
    path.join(backendRoot, 'node_modules', 'prisma/build/index.js'),
    'migrate',
    'status',
    '--schema',
    'prisma/schema.prisma',
  ], {
    cwd: backendRoot,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (migrationStatus.error) {
    console.error(`[isolated-test] ${migrationStatus.error.message}`);
    process.exit(1);
  }
  if (migrationStatus.status !== 0) fail('Apply all migrations to this isolated test database before running E2E tests.');

  const seedPlatform = `
    const { Client } = require('pg');
    (async () => {
      const client = new Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      await client.query("SELECT set_config('app.system_job', 'on', false)");
      await client.query("SELECT set_config('app.actor_user_id', '', false)");
      await client.query("SELECT set_config('app.client_ip', '127.0.0.1', false)");
      await client.query(
        'INSERT INTO "Hospital" ("id","name","slug","timezone","isActive","isPlatformTenant","createdAt","updatedAt") SELECT $1,$2,$3,$4,true,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE NOT EXISTS (SELECT 1 FROM "Hospital" WHERE "isPlatformTenant" = true)',
        ['00000000-0000-4000-8000-000000000001', 'MedCore Isolated Platform', 'medcore-isolated-platform', 'UTC'],
      );
      await client.end();
    })().catch((error) => { console.error(error.message); process.exit(1); });
  `;
  const platformSeed = spawnSync(process.execPath, ['-e', seedPlatform], {
    cwd: backendRoot,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (platformSeed.error) fail(platformSeed.error.message);
  if (platformSeed.status !== 0) fail('Could not provision the synthetic platform tenant in the isolated E2E database.');
}

const [entry, ...args] = commands[commandName];
const result = spawnSync(process.execPath, [path.join(backendRoot, 'node_modules', entry), ...args], {
  cwd: backendRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});

if (result.error) {
  console.error(`[isolated-test] ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
