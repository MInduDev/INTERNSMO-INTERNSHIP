import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

@ApiTags('health')
@Controller({ path: 'health', version: '1' })
class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService) {}

  @Get('live')
  live(): { status: string } { return { status: 'ok' }; }

  @Get('ready')
  async ready(): Promise<{ status: string; dependencies: { postgres: string; redis: string } }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const redis = await this.redis.client.ping();
      if (redis !== 'PONG') throw new Error('Unexpected Redis health response');
      return { status: 'ok', dependencies: { postgres: 'ok', redis: 'ok' } };
    } catch {
      throw new ServiceUnavailableException({ code: 'DEPENDENCY_UNAVAILABLE', message: 'A required service is unavailable' });
    }
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
