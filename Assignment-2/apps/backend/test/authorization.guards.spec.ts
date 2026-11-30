import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../src/common/auth-types';
import { PermissionsGuard, RolesGuard } from '../src/common/authorization.guards';
import { PERMISSIONS_KEY } from '../src/common/permissions.decorator';
import { ROLES_KEY } from '../src/common/roles.decorator';

describe('Authorization guards', () => {
  const patient: AuthenticatedActor = {
    userId: 'user-a', hospitalId: 'hospital-a', role: UserRole.PATIENT,
    tokenId: 'token', tokenVersion: '0', tokenExpiresAt: 2_000_000_000,
    email: 'patient@example.test', firstName: 'Test', lastName: 'Patient', canApproveLabReports: false,
  };

  function context(handler: () => unknown, user?: AuthenticatedActor): ExecutionContext {
    class TestController {}
    return {
      getHandler: () => handler,
      getClass: () => TestController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
  }

  it('allows only the explicitly annotated roles', () => {
    const endpoint = () => undefined;
    Reflect.defineMetadata(ROLES_KEY, [UserRole.PATIENT], endpoint);
    const guard = new RolesGuard(new Reflector());
    expect(guard.canActivate(context(endpoint, patient))).toBe(true);
    expect(guard.canActivate(context(endpoint, { ...patient, role: UserRole.DOCTOR }))).toBe(false);
    expect(guard.canActivate(context(endpoint))).toBe(false);
  });

  it('checks every declared permission and does not grant a role bypass', () => {
    const endpoint = () => undefined;
    Reflect.defineMetadata(PERMISSIONS_KEY, ['appointments:create'], endpoint);
    const guard = new PermissionsGuard(new Reflector());
    expect(guard.canActivate(context(endpoint, patient))).toBe(true);
    expect(() => guard.canActivate(context(endpoint, { ...patient, role: UserRole.DOCTOR }))).toThrow(ForbiddenException);
  });
});
