import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { RedisService } from '../modules/redis/redis.service';

const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return { count, redis.call('PTTL', KEYS[1]) }
`;

const API_PATH = /^\/api(?:\/|$)/;
const AUTH_PATH = /^\/api\/v\d+\/auth(?:\/|$)/;

async function consume(
  redis: RedisService,
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const result = await redis.client.eval(RATE_LIMIT_LUA, 1, key, String(windowMs)) as [number, number];
  const count = Number(result[0]);
  const ttl = Number(result[1]);
  if (!Number.isSafeInteger(count) || !Number.isFinite(ttl) || ttl < 0) {
    throw new Error('Redis returned an invalid rate-limit counter');
  }
  return { allowed: count <= limit, retryAfterSeconds: Math.max(1, Math.ceil(ttl / 1000)) };
}

export function createRateLimitMiddleware(redis: RedisService) {
  const logger = new Logger('RateLimitMiddleware');
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const path = request.path;
    if (!API_PATH.test(path)) return next();

    const ip = request.ip || request.socket.remoteAddress || 'unknown';
    const ipHash = createHash('sha256').update(ip).digest('hex');
    const limits = [
      { matches: true, key: `rate:api:${ipHash}`, limit: 1000, windowMs: 60_000, message: 'Too many API requests' },
      {
        matches: AUTH_PATH.test(path),
        key: `rate:auth:${ipHash}`,
        limit: 100,
        windowMs: 15 * 60_000,
        message: 'Too many authentication requests',
      },
    ];

    try {
      for (const limit of limits) {
        if (!limit.matches) continue;
        const result = await consume(redis, limit.key, limit.limit, limit.windowMs);
        if (!result.allowed) {
          response.setHeader('Retry-After', String(result.retryAfterSeconds));
          response.status(429).json({
            success: false,
            error: { code: 'RATE_LIMITED', message: limit.message },
          });
          return;
        }
      }
      return next();
    } catch (error) {
      logger.error(`Redis rate limiting failed (${error instanceof Error ? error.name : 'UnknownError'})`);
      response.status(503).json({
        success: false,
        error: { code: 'RATE_LIMIT_UNAVAILABLE', message: 'Request processing is temporarily unavailable' },
      });
    }
  };
}
