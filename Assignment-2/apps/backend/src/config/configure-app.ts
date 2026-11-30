import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import helmet from 'helmet';
import { timingSafeEqual } from 'node:crypto';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ApiExceptionFilter } from '../common/api-exception.filter';
import { ApiResponseInterceptor } from '../common/api-response.interceptor';
import { RedisService } from '../modules/redis/redis.service';
import { TenantContextInterceptor } from '../common/tenant-context.interceptor';
import { createRateLimitMiddleware } from '../common/rate-limit.middleware';

export function parseTrustProxyHops(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  if (!/^\d+$/.test(value)) throw new Error('TRUST_PROXY_HOPS must be a non-negative integer');
  const hops = Number(value);
  if (!Number.isSafeInteger(hops)) throw new Error('TRUST_PROXY_HOPS must be a non-negative integer');
  return hops;
}

export function configureApp(app: INestApplication): void {
  const trustProxyHops = parseTrustProxyHops(process.env.TRUST_PROXY_HOPS);
  (app.getHttpAdapter().getInstance() as Express).set('trust proxy', trustProxyHops);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        blockAllMixedContent: [],
        fontSrc: ["'self'", 'https:', 'data:'],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
        upgradeInsecureRequests: [],
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
    frameguard: { action: 'deny' },
    noSniff: true,
  }));
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.use((request, response, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next();
    const csrfCookie = typeof request.cookies?.medcore_csrf === 'string' ? request.cookies.medcore_csrf : '';
    if (!csrfCookie) return next();
    const csrfHeader = request.get('x-csrf-token');
    if (!csrfHeader) {
      response.status(403).json({
        success: false,
        error: { code: 'CSRF_TOKEN_MISSING', message: 'A CSRF token is required for this request' },
      });
      return;
    }
    const cookieBytes = Buffer.from(csrfCookie);
    const headerBytes = Buffer.from(csrfHeader);
    if (cookieBytes.length !== headerBytes.length || !timingSafeEqual(cookieBytes, headerBytes)) {
      response.status(403).json({
        success: false,
        error: { code: 'CSRF_TOKEN_INVALID', message: 'The CSRF token is invalid' },
      });
      return;
    }
    next();
  });
  app.enableCors({
    origin: process.env.CORS_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean) ?? [],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-CSRF-Token'],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
  app.useGlobalInterceptors(app.get(TenantContextInterceptor), new ApiResponseInterceptor());
  app.useGlobalFilters(new ApiExceptionFilter());

  const redis = app.get(RedisService);
  app.use(createRateLimitMiddleware(redis));

  const swaggerConfig = new DocumentBuilder()
    .setTitle('MedCore HMS API')
    .setDescription('Versioned REST API for MedCore HMS. Authentication is tenant-scoped; protected routes require a bearer access token.')
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth('medcore_refresh', { type: 'apiKey', in: 'cookie' })
    .build();
  const openApiDocument = SwaggerModule.createDocument(app, swaggerConfig);
  for (const [path, pathItem] of Object.entries(openApiDocument.paths)) {
    if (!pathItem) continue;
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!operation || typeof operation !== 'object' || !('responses' in operation)) continue;
      const apiOperation = operation as { operationId?: string; summary?: string; tags?: string[]; responses: Record<string, { description?: string }> };
      const operationName = apiOperation.operationId?.replace(/_controller_/i, '').replace(/_/g, ' ');
      apiOperation.summary ??= operationName
        ? `${method.toUpperCase()} ${path}: ${operationName}`
        : `${method.toUpperCase()} ${path}`;
      apiOperation.tags ??= [path.split('/').filter(Boolean)[2] ?? 'API'];
      const responses = apiOperation.responses;
      const authOkRoutes = [
        '/auth/google', '/auth/verify-email', '/auth/resend-verification', '/auth/change-password',
        '/auth/accept-invitation', '/auth/login', '/auth/refresh', '/auth/forgot-password',
        '/auth/reset-password', '/auth/verify-phone', '/auth/logout',
      ];
      const successStatus = method !== 'post'
        ? '200'
        : path.endsWith('/auth/phone-otp')
          ? '202'
          : authOkRoutes.some((route) => path.endsWith(route))
            ? '200'
            : '201';
      responses[successStatus] ??= {
        description: method === 'get'
          ? `Successful response for ${method.toUpperCase()} ${path}.`
          : `Request completed successfully for ${method.toUpperCase()} ${path}.`,
      };
      responses['400'] ??= { description: 'The request was invalid or failed DTO validation.' };
      responses['401'] ??= { description: 'Authentication is required or the access token is invalid.' };
      responses['403'] ??= { description: 'The authenticated actor is not authorized for this operation.' };
    }
  }
  SwaggerModule.setup('api/docs', app, openApiDocument);
}
