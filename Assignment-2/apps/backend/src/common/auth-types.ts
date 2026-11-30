import { UserRole } from '@prisma/client';

export interface AuthenticatedActor {
  userId: string;
  hospitalId: string;
  role: UserRole;
  tokenId: string;
  tokenVersion: string;
  tokenExpiresAt: number;
  email: string;
  firstName: string;
  lastName: string;
  canApproveLabReports: boolean;
}

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly string[]>> = {
  SUPER_ADMIN: ['hospitals:list'],
  SYSTEM: [],
  HOSPITAL_ADMIN: [],
  DOCTOR: ['doctors:read', 'appointments:read', 'appointments:status:update', 'availability:manage:self', 'medical-records:create', 'medical-records:read', 'medical-records:append', 'medical-records:amend', 'medical-records:attachments:write', 'prescriptions:create', 'prescriptions:pdf:read', 'lab-orders:create', 'medicines:read', 'notifications:read'],
  NURSE: ['doctors:read', 'medical-records:read', 'medical-records:attachments:read', 'notifications:read'],
  RECEPTIONIST: ['doctors:read', 'appointments:create', 'appointments:read', 'appointments:status:update', 'invoices:create', 'notifications:read'],
  LAB_TECHNICIAN: ['doctors:read', 'lab-results:update', 'notifications:read'],
  PHARMACIST: ['doctors:read', 'medicines:read', 'notifications:read'],
  ACCOUNTANT: ['doctors:read', 'invoices:create', 'analytics:revenue:read', 'notifications:read'],
  PATIENT: ['doctors:read', 'appointments:create', 'appointments:read:own', 'medical-records:own:read', 'medical-records:attachments:own:read', 'prescriptions:pdf:own:read', 'notifications:read'],
};

export function permissionsForRole(role: UserRole): readonly string[] {
  return ROLE_PERMISSIONS[role];
}
