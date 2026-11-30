import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, Observable } from 'rxjs';

@Injectable()
export class ApiResponseInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((data: unknown) => {
      if (data && typeof data === 'object' && 'success' in data) return data;
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const page = data as { items?: unknown; page?: unknown; pageSize?: unknown; total?: unknown };
        if (
          Array.isArray(page.items)
          && Number.isInteger(page.page) && Number(page.page) >= 1
          && Number.isInteger(page.pageSize) && Number(page.pageSize) >= 1
          && Number.isInteger(page.total) && Number(page.total) >= 0
        ) {
          const pageNumber = Number(page.page);
          const pageSize = Number(page.pageSize);
          const total = Number(page.total);
          return {
            success: true,
            data: page.items,
            message: 'OK',
            meta: { page: pageNumber, limit: pageSize, total, totalPages: Math.ceil(total / pageSize) },
            legacyData: data,
          };
        }
      }
      return { success: true, data: data ?? null, message: 'OK' };
    }));
  }
}
