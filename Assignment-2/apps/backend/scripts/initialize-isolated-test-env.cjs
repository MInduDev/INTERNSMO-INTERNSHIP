'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const envPath = path.resolve(__dirname, '..', '..', '..', '.env.test.local');
const variables = [
  'TEST_POSTGRES_PASSWORD',
  'TEST_REDIS_PASSWORD',
  'TEST_JWT_ACCESS_SECRET',
  'TEST_JWT_REFRESH_SECRET',
];
const contents = variables
  .map((name) => `${name}=${randomBytes(32).toString('hex')}`)
  .join('\n')
  .concat('\n');

try {
  const descriptor = fs.openSync(envPath, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, contents, { encoding: 'utf8' });
  } finally {
    fs.closeSync(descriptor);
  }
  console.log('Created ignored local test credentials at .env.test.local; values were not printed.');
} catch (error) {
  if (error && error.code === 'EEXIST') {
    console.error('Refusing to overwrite existing .env.test.local.');
    process.exitCode = 1;
  } else {
    throw error;
  }
}
