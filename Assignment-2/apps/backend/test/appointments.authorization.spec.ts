import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../src/common/authorization.guards';
import { AppointmentsController, DoctorAvailabilityController } from '../src/modules/appointments/appointments.controller';
import { AppointmentsService } from '../src/modules/appointments/appointments.service';

describe('appointment role authorization', () => {
  const guard = new RolesGuard(new Reflector());
  const appointments = new AppointmentsController({} as AppointmentsService);
  const availability = new DoctorAvailabilityController({} as AppointmentsService);
  const interactiveRoles = Object.values(UserRole).filter((role) => role !== UserRole.SYSTEM);

  function canAccess(controller: object, handlerName: string, role: UserRole): boolean {
    const prototype = Object.getPrototypeOf(controller) as Record<string, unknown>;
    const handler = prototype[handlerName];
    const context = {
      getHandler: () => handler,
      getClass: () => controller.constructor,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
    return guard.canActivate(context);
  }

  it('restricts each appointment endpoint to its defined role set across all nine interactive roles', () => {
    const endpoints: Array<{ controller: object; method: string; allowed: UserRole[] }> = [
      { controller: appointments, method: 'availability', allowed: [UserRole.PATIENT, UserRole.RECEPTIONIST] },
      { controller: appointments, method: 'book', allowed: [UserRole.PATIENT, UserRole.RECEPTIONIST] },
      { controller: appointments, method: 'list', allowed: [UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT] },
      { controller: appointments, method: 'get', allowed: [UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT] },
      { controller: appointments, method: 'history', allowed: [UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT] },
      { controller: appointments, method: 'reschedule', allowed: [UserRole.RECEPTIONIST] },
      { controller: appointments, method: 'setStatus', allowed: [UserRole.DOCTOR, UserRole.RECEPTIONIST] },
      { controller: availability, method: 'mine', allowed: [UserRole.DOCTOR] },
      { controller: availability, method: 'create', allowed: [UserRole.DOCTOR] },
      { controller: availability, method: 'update', allowed: [UserRole.DOCTOR] },
      { controller: availability, method: 'deactivate', allowed: [UserRole.DOCTOR] },
      { controller: availability, method: 'exception', allowed: [UserRole.DOCTOR] },
    ];

    for (const endpoint of endpoints) {
      for (const role of interactiveRoles) {
        expect(canAccess(endpoint.controller, endpoint.method, role)).toBe(endpoint.allowed.includes(role));
      }
      expect(canAccess(endpoint.controller, endpoint.method, UserRole.SYSTEM)).toBe(false);
    }
    expect(interactiveRoles).toHaveLength(9);
  });
});
