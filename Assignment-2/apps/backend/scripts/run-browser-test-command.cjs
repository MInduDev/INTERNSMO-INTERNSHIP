'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const dotenv = require('dotenv');

const repositoryRoot = path.resolve(__dirname, '..', '..', '..');
const backendRoot = path.resolve(__dirname, '..');
const testEnv = dotenv.parse(fs.readFileSync(path.join(repositoryRoot, '.env.test.local')));
const browserEnvPath = path.join(repositoryRoot, '.env.browser-test.local');

if (!fs.existsSync(browserEnvPath)) {
  console.error('Run node apps/backend/scripts/seed-browser-fixtures.cjs first.');
  process.exit(1);
}

const browserEnv = dotenv.parse(fs.readFileSync(browserEnvPath));
const databasePassword = testEnv.TEST_POSTGRES_PASSWORD;
const redisPassword = testEnv.TEST_REDIS_PASSWORD;

Object.assign(process.env, {
  DATABASE_URL: `postgresql://medcore_test_user:${encodeURIComponent(databasePassword)}@127.0.0.1:25432/medcore_test?schema=public`,
  REDIS_URL: `redis://default:${encodeURIComponent(redisPassword)}@127.0.0.1:26379/0`,
  JWT_ACCESS_SECRET: testEnv.TEST_JWT_ACCESS_SECRET,
  JWT_REFRESH_SECRET: testEnv.TEST_JWT_REFRESH_SECRET,
  NODE_ENV: 'test',
  APP_PORT: '3101',
  CORS_ORIGINS: 'http://localhost:3100,http://127.0.0.1:3100',
  TRUST_PROXY_HOPS: '0',
  WEB_APP_URL: 'http://localhost:3100',
  TEST_PROVIDER_MODE: 'true',
  TEST_STORAGE_MODE: 'memory',
});

const prismaGenerate = spawnSync(process.execPath, [path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js'), 'generate', '--schema', 'prisma/schema.prisma'], {
  cwd: backendRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});
if (prismaGenerate.status !== 0) process.exit(prismaGenerate.status ?? 1);

const migrateDeploy = spawnSync(process.execPath, [path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], {
  cwd: backendRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});
if (migrateDeploy.status !== 0) process.exit(migrateDeploy.status ?? 1);

const seed = spawnSync(process.execPath, [path.join(repositoryRoot, 'apps', 'backend', 'scripts', 'seed-browser-fixtures.cjs')], {
  cwd: repositoryRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});
if (seed.status !== 0) process.exit(seed.status ?? 1);

const child = spawn(process.execPath, [path.join(backendRoot, 'node_modules', '@nestjs', 'cli', 'bin', 'nest.js'), 'start'], {
  cwd: backendRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});

child.on('exit', (code) => process.exit(code ?? 1));
