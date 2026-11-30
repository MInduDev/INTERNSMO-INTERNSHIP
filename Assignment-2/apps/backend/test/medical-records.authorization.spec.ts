import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../src/common/authorization.guards';
import { MedicalRecordsController } from '../src/modules/medical-records/medical-records.controller';
import { MedicalRecordsService } from '../src/modules/medical-records/medical-records.service';

describe('medical-records role authorization', () => {
  const guard = new RolesGuard(new Reflector());
  const controller = new MedicalRecordsController({} as MedicalRecordsService);
  const roles = Object.values(UserRole);

  function canAccess(methodName: string, role: UserRole): boolean {
    const handler = Object.getPrototypeOf(controller)[methodName] as unknown;
    const context = {
      getHandler: () => handler,
      getClass: () => controller.constructor,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context);
  }

  it('grants only PRD roles to each endpoint and keeps all other roles denied', () => {
    const endpoints: Array<{ method: string; allowed: UserRole[] }> = [
      { method: 'start', allowed: [UserRole.DOCTOR] },
      { method: 'list', allowed: [UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT] },
      { method: 'append', allowed: [UserRole.DOCTOR, UserRole.NURSE] },
      { method: 'amend', allowed: [UserRole.DOCTOR, UserRole.NURSE] },
      { method: 'upload', allowed: [UserRole.DOCTOR] },
      { method: 'download', allowed: [UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT] },
    ];
    for (const endpoint of endpoints) {
      for (const role of roles) expect(canAccess(endpoint.method, role)).toBe(endpoint.allowed.includes(role));
    }
  });
});
