import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { TenantAccessService } from '../src/common/tenant-access.service';
import { AuthenticatedActor } from '../src/common/auth-types';

describe('TenantAccessService', () => {
  const access = new TenantAccessService();
  const actor: AuthenticatedActor = {
    userId: 'actor-a', hospitalId: 'hospital-a', role: UserRole.PATIENT,
    tokenId: 'token', tokenVersion: '0', tokenExpiresAt: 2_000_000_000,
    email: 'actor@example.test', firstName: 'Test', lastName: 'Actor', canApproveLabReports: false,
  };

  it.each(Object.values(UserRole).filter((role) => role !== UserRole.SUPER_ADMIN))(
    '%s cannot select a different hospital', (role) => {
      expect(() => access.resolveHospitalId({ ...actor, role }, 'hospital-b')).toThrow(ForbiddenException);
    },
  );

  it('allows only Super Admin to select an explicit other hospital', () => {
    expect(access.resolveHospitalId({ ...actor, role: UserRole.SUPER_ADMIN }, 'hospital-b')).toBe('hospital-b');
    expect(access.resolveHospitalId(actor, undefined)).toBe('hospital-a');
  });
});
