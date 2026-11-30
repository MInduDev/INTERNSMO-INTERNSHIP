import { ForbiddenException, Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { AuthenticatedActor } from './auth-types';

@Injectable()
export class TenantContextService {
  private readonly storage = new AsyncLocalStorage<{
    userId?: string; actorHospitalId?: string; hospitalId?: string; role?: AuthenticatedActor['role']; clientIp?: string; requestId?: string; inTransaction?: boolean; systemJob?: boolean; platformOperation?: boolean;
  }>();

  run<T>(actor: AuthenticatedActor, clientIp: string | undefined, requestId: string | undefined, callback: () => T): T {
    return this.storage.run({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId }, callback);
  }

  runAsHospital<T>(actor: AuthenticatedActor, hospitalId: string, clientIp: string | undefined, requestId: string | undefined, callback: () => T): T {
    if (actor.role !== 'SUPER_ADMIN' && actor.hospitalId !== hospitalId) {
      throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED', message: 'The requested resource is outside the authenticated hospital' });
    }
    return this.storage.run({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp, requestId }, callback);
  }

  runAsPlatform<T>(actor: AuthenticatedActor, clientIp: string | undefined, requestId: string | undefined, callback: () => T): T {
    if (actor.role !== 'SUPER_ADMIN') throw new ForbiddenException('Platform-wide access requires Super Admin');
    return this.storage.run({ userId: actor.userId, actorHospitalId: actor.hospitalId, role: actor.role, clientIp, requestId, platformOperation: true }, callback);
  }

  runWithWriteContext<T>(context: { userId?: string; actorHospitalId?: string; hospitalId?: string; role?: AuthenticatedActor['role']; clientIp?: string; requestId?: string; systemJob?: boolean; platformOperation?: boolean; inTransaction?: boolean }, callback: () => T): T {
    return this.storage.run({ ...context, inTransaction: context.inTransaction ?? true }, callback);
  }

  current(): ReturnType<typeof this.storage.getStore> {
    return this.storage.getStore();
  }
}
