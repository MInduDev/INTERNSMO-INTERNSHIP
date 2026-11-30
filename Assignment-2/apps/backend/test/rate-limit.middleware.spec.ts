import type { NextFunction, Request, Response } from 'express';
import { RedisService } from '../src/modules/redis/redis.service';
import { createRateLimitMiddleware } from '../src/common/rate-limit.middleware';

class MemoryRedis {
  private readonly counters = new Map<string, { count: number; expiresAt: number }>();

  async eval(_script: string, _keyCount: number, key: string, windowMs: string): Promise<[number, number]> {
    const now = Date.now();
    const current = this.counters.get(key);
    if (!current || current.expiresAt <= now) {
      const next = { count: 1, expiresAt: now + Number(windowMs) };
      this.counters.set(key, next);
      return [next.count, Number(windowMs)];
    }
    current.count += 1;
    return [current.count, current.expiresAt - now];
  }
}

function setup() {
  const client = new MemoryRedis();
  const middleware = createRateLimitMiddleware({ client } as unknown as RedisService);

  async function send(path: string, ip: string): Promise<{ status: number; body: unknown; next: jest.Mock }> {
    let statusCode = 200;
    let body: unknown;
    const next = jest.fn();
    const nextFunction: NextFunction = () => next();
    const response = {
      setHeader: jest.fn(),
      status: jest.fn((status: number) => {
        statusCode = status;
        return response;
      }),
      json: jest.fn((value: unknown) => {
        body = value;
        return response;
      }),
    } as unknown as Response;
    await middleware({ path, ip, socket: { remoteAddress: ip } } as Request, response, nextFunction);
    return { status: statusCode, body, next };
  }

  return { send };
}

describe('Redis request rate limits', () => {
  afterEach(() => jest.useRealTimers());

  it('allows the 100th auth request and responds 429 to the 101st per IP', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { send } = setup();
    let result: Awaited<ReturnType<typeof send>> | undefined;
    for (let count = 0; count < 100; count += 1) result = await send('/api/v1/auth/me', '198.51.100.10');
    expect(result?.next).toHaveBeenCalledTimes(1);

    const exceeded = await send('/api/v1/auth/logout', '198.51.100.10');
    expect(exceeded.status).toBe(429);
    expect(exceeded.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('keeps auth limits separate by IP and resets the 15-minute window', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { send } = setup();
    for (let count = 0; count < 100; count += 1) await send('/api/v1/auth/login', '198.51.100.11');
    expect((await send('/api/v1/auth/login', '198.51.100.12')).status).toBe(200);
    expect((await send('/api/v1/auth/login', '198.51.100.11')).status).toBe(429);

    jest.advanceTimersByTime(15 * 60_000);
    expect((await send('/api/v1/auth/refresh', '198.51.100.11')).status).toBe(200);
  });

  it('allows the 1000th API request, responds 429 to the 1001st, and resets after one minute', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { send } = setup();
    let result: Awaited<ReturnType<typeof send>> | undefined;
    for (let count = 0; count < 1000; count += 1) result = await send('/api/v1/health/ready', '198.51.100.20');
    expect(result?.next).toHaveBeenCalledTimes(1);
    expect((await send('/api/v1/health/ready', '198.51.100.20')).status).toBe(429);

    jest.advanceTimersByTime(60_000);
    expect((await send('/api/v1/health/ready', '198.51.100.20')).status).toBe(200);
  });
});
