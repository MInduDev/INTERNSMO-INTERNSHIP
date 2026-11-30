import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { AuthenticatedActor } from './auth-types';
import { TenantContextService } from './tenant-context.service';

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(private readonly tenantContext: TenantContextService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedActor; ip?: string; id?: string }>();
    const actor = request.user;
    if (!actor) return next.handle();
    return new Observable((subscriber) => this.tenantContext.run(actor, request.ip, request.id, () => next.handle().subscribe(subscriber)));
  }
}
