import { ForbiddenException, Injectable } from '@nestjs/common';
import { AuthenticatedActor } from './auth-types';

@Injectable()
export class TenantAccessService {
  resolveHospitalId(actor: AuthenticatedActor, requestedHospitalId?: string): string {
    if (requestedHospitalId && requestedHospitalId !== actor.hospitalId && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED', message: 'The requested resource is outside the authenticated hospital' });
    }
    return requestedHospitalId ?? actor.hospitalId;
  }

  tenantWhere<T extends Record<string, unknown>>(actor: AuthenticatedActor, requestedHospitalId: string | undefined, where: T): T & { hospitalId: string } {
    const hospitalId = this.resolveHospitalId(actor, requestedHospitalId);
    return { ...where, hospitalId };
  }

  assertSameHospital(actor: AuthenticatedActor, owningHospitalId: string): void {
    if (actor.hospitalId !== owningHospitalId) throw new ForbiddenException({ code: 'TENANT_ACCESS_DENIED', message: 'The requested resource is outside the authenticated hospital' });
  }

  assertPlatformAdmin(actor: AuthenticatedActor): void {
    if (actor.role !== 'SUPER_ADMIN') throw new ForbiddenException({ code: 'PLATFORM_ACCESS_DENIED', message: 'This operation requires Super Admin' });
  }
}
