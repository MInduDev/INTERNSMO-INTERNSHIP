export function validateEnvironment(env: Record<string, unknown>): Record<string, unknown> {
  const required = ['DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  for (const key of required) {
    if (typeof env[key] !== 'string' || !env[key]) throw new Error(`Missing required environment variable: ${key}`);
  }
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (!/^(?:[a-fA-F0-9]{2}){32,}$/.test(String(env[key]))) {
      throw new Error(`${key} must be at least 64 hexadecimal characters representing 32 or more bytes`);
    }
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) throw new Error('JWT access and refresh secrets must differ');
  for (const key of ['GOOGLE_CLIENT_ID', 'NEXT_PUBLIC_GOOGLE_CLIENT_ID']) {
    if (env[key] !== undefined && typeof env[key] !== 'string') throw new Error(`${key} must be a string when configured`);
  }
  const port = Number(env.APP_PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('APP_PORT must be a valid TCP port');
  const origins = String(env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((v) => v.trim()).filter(Boolean);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) throw new Error('CORS_ORIGINS must contain comma-separated origins');
  }
  if (env.CLINICAL_ENCRYPTION_KEY && Buffer.byteLength(String(env.CLINICAL_ENCRYPTION_KEY), 'utf8') < 32) {
    throw new Error('CLINICAL_ENCRYPTION_KEY must contain at least 32 bytes when configured');
  }
  if (env.CLINICAL_ENCRYPTION_KEY_VERSION !== undefined
    && (!Number.isSafeInteger(Number(env.CLINICAL_ENCRYPTION_KEY_VERSION)) || Number(env.CLINICAL_ENCRYPTION_KEY_VERSION) < 1)) {
    throw new Error('CLINICAL_ENCRYPTION_KEY_VERSION must be a positive integer');
  }
  if (!!env.S3_ACCESS_KEY_ID !== !!env.S3_SECRET_ACCESS_KEY) {
    throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together');
  }
  if (env.SMTP_PORT !== undefined) {
    const smtpPort = Number(env.SMTP_PORT);
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) throw new Error('SMTP_PORT must be a valid TCP port');
  }
  if (!!env.SMTP_USER !== !!env.SMTP_PASSWORD) throw new Error('SMTP_USER and SMTP_PASSWORD must be configured together');
  if (env.SMTP_SECURE !== undefined && !['true', 'false'].includes(String(env.SMTP_SECURE))) {
    throw new Error('SMTP_SECURE must be true or false');
  }
  return { ...env, APP_PORT: port, CORS_ORIGINS: origins.join(',') };
}
