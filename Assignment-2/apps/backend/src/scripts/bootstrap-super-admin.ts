import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PlatformBootstrapService } from '../modules/hospitals/platform-bootstrap.service';

async function main(): Promise<void> {
  const context = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const result = await context.get(PlatformBootstrapService).bootstrap();
    if (result.created) {
      process.stdout.write('Platform bootstrap completed. Super Admin account created.\n');
    } else if (result.credentialsSynced) {
      process.stdout.write('Existing Super Admin account recovered; password synchronized from .env.\n');
    } else {
      process.stdout.write('Platform bootstrap is already complete. No credentials changed.\n');
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : 'UnknownError';
    const code = error && typeof error === 'object' && 'code' in error ? ` (${String((error as { code?: unknown }).code)})` : '';
    const meta = error && typeof error === 'object' && 'meta' in error ? (error as { meta?: Record<string, unknown> }).meta : undefined;
    const databaseCode = typeof meta?.code === 'string' ? `; database code ${meta.code}` : '';
    let databaseMessage = typeof meta?.message === 'string' ? meta.message : error instanceof Error ? error.message : '';
    for (const key of ['BOOTSTRAP_SUPER_ADMIN_PASSWORD', 'BOOTSTRAP_SUPER_ADMIN_EMAIL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'DATABASE_URL', 'REDIS_URL']) {
      const secret = process.env[key];
      if (secret) databaseMessage = databaseMessage.replaceAll(secret, '[REDACTED]');
    }
    process.stderr.write(`Platform bootstrap did not complete (${name}${code}${databaseCode})${databaseMessage ? `: ${databaseMessage}` : ''}. No credentials were logged.\n`);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

void main();
