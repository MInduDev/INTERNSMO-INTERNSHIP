import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { Logger } from '@nestjs/common';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const responseBody = exception instanceof HttpException ? exception.getResponse() : undefined;
    const body = typeof responseBody === 'object' && responseBody !== null ? responseBody as Record<string, unknown> : {};
    const message = typeof body.message === 'string' ? body.message : Array.isArray(body.message) ? 'Request validation failed' : status >= 500 ? 'An unexpected error occurred' : typeof responseBody === 'string' ? responseBody : 'Request failed';
    const code = typeof body.code === 'string' ? body.code : status >= 500 ? 'INTERNAL_ERROR' : HttpStatus[status]?.toUpperCase() ?? 'REQUEST_FAILED';
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception : new Error(String(exception)), `Unhandled request failure: ${request.method} ${request.path} (${status})`);
    }
    response.status(status).json({ success: false, error: { code, message }, requestId: request.id });
  }
}
