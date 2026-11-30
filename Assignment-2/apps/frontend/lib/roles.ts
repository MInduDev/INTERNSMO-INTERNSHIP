import type { UserRole } from './types';

export interface NavItem {
  label: string;
  href: string;
  icon:
    | 'dashboard'
    | 'hospitals'
    | 'onboard'
    | 'departments'
    | 'staff'
    | 'doctors'
    | 'beds'
    | 'billing'
    | 'appointments'
    | 'calendar'
    | 'patients'
    | 'records'
    | 'prescriptions'
    | 'lab'
    | 'approvals'
    | 'catalogue'
    | 'inventory'
    | 'batches'
    | 'alerts'
    | 'dispense'
    | 'payments'
    | 'notifications'
    | 'profile'
    | 'sample';
}

export const ALL_ROLES: readonly UserRole[] = [
  'SUPER_ADMIN',
  'HOSPITAL_ADMIN',
  'DOCTOR',
  'NURSE',
  'RECEPTIONIST',
  'LAB_TECHNICIAN',
  'PHARMACIST',
  'ACCOUNTANT',
  'PATIENT',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  HOSPITAL_ADMIN: 'Hospital Admin',
  DOCTOR: 'Doctor',
  NURSE: 'Nurse',
  RECEPTIONIST: 'Receptionist',
  LAB_TECHNICIAN: 'Lab Technician',
  PHARMACIST: 'Pharmacist',
  ACCOUNTANT: 'Accountant',
  PATIENT: 'Patient',
};

export const ROLE_HOME_ROUTE: Record<UserRole, string> = {
  SUPER_ADMIN: '/super-admin/dashboard',
  HOSPITAL_ADMIN: '/hospital-admin/dashboard',
  DOCTOR: '/doctor/dashboard',
  NURSE: '/nurse/dashboard',
  RECEPTIONIST: '/receptionist/dashboard',
  LAB_TECHNICIAN: '/lab-technician/dashboard',
  PHARMACIST: '/pharmacist/dashboard',
  ACCOUNTANT: '/accountant/dashboard',
  PATIENT: '/portal/dashboard',
};

export const ROLE_NAVIGATION: Record<UserRole, NavItem[]> = {
  SUPER_ADMIN: [
    { label: 'Dashboard', href: '/super-admin/dashboard', icon: 'dashboard' },
    { label: 'Hospitals', href: '/super-admin/hospitals', icon: 'hospitals' },
    { label: 'Onboard Hospital', href: '/super-admin/hospitals/onboard', icon: 'onboard' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  HOSPITAL_ADMIN: [
    { label: 'Dashboard', href: '/hospital-admin/dashboard', icon: 'dashboard' },
    { label: 'Departments', href: '/hospital-admin/departments', icon: 'departments' },
    { label: 'Staff Directory', href: '/hospital-admin/staff', icon: 'staff' },
    { label: 'Doctors', href: '/hospital-admin/doctors', icon: 'doctors' },
    { label: 'Rooms & Beds', href: '/hospital-admin/rooms-beds', icon: 'beds' },
    { label: 'Billing & Payments', href: '/hospital-admin/billing', icon: 'billing' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  DOCTOR: [
    { label: 'Dashboard', href: '/doctor/dashboard', icon: 'dashboard' },
    { label: 'Appointments', href: '/doctor/appointments', icon: 'appointments' },
    { label: 'Availability', href: '/doctor/availability', icon: 'calendar' },
    { label: 'Patients & EMR', href: '/doctor/patients', icon: 'patients' },
    { label: 'Prescriptions', href: '/doctor/prescriptions', icon: 'prescriptions' },
    { label: 'Lab Orders', href: '/doctor/lab-orders', icon: 'lab' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  NURSE: [
    { label: 'Dashboard', href: '/nurse/dashboard', icon: 'dashboard' },
    { label: 'Patient Records', href: '/nurse/records', icon: 'records' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  RECEPTIONIST: [
    { label: 'Dashboard', href: '/receptionist/dashboard', icon: 'dashboard' },
    { label: 'Appointments', href: '/receptionist/appointments', icon: 'appointments' },
    { label: 'Book Appointment', href: '/receptionist/book-appointment', icon: 'calendar' },
    { label: 'Invoices', href: '/receptionist/invoices', icon: 'billing' },
    { label: 'Sample Intake', href: '/receptionist/sample-intake', icon: 'sample' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  LAB_TECHNICIAN: [
    { label: 'Dashboard', href: '/lab-technician/dashboard', icon: 'dashboard' },
    { label: 'Lab Orders', href: '/lab-technician/orders', icon: 'lab' },
    { label: 'Approvals', href: '/lab-technician/approvals', icon: 'approvals' },
    { label: 'Test Catalogue', href: '/lab-technician/catalogue', icon: 'catalogue' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  PHARMACIST: [
    { label: 'Dashboard', href: '/pharmacist/dashboard', icon: 'dashboard' },
    { label: 'Inventory', href: '/pharmacist/inventory', icon: 'inventory' },
    { label: 'Batches', href: '/pharmacist/batches', icon: 'batches' },
    { label: 'Alerts & Movements', href: '/pharmacist/alerts', icon: 'alerts' },
    { label: 'Dispensing', href: '/pharmacist/dispensing', icon: 'dispense' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  ACCOUNTANT: [
    { label: 'Dashboard', href: '/accountant/dashboard', icon: 'dashboard' },
    { label: 'Invoices', href: '/accountant/invoices', icon: 'billing' },
    { label: 'Payments', href: '/accountant/payments', icon: 'payments' },
    { label: 'Notifications', href: '/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/profile', icon: 'profile' },
  ],
  PATIENT: [
    { label: 'Dashboard', href: '/portal/dashboard', icon: 'dashboard' },
    { label: 'Book Appointment', href: '/portal/book-appointment', icon: 'calendar' },
    { label: 'Appointments', href: '/portal/appointments', icon: 'appointments' },
    { label: 'Medical Records', href: '/portal/medical-records', icon: 'records' },
    { label: 'Prescriptions', href: '/portal/prescriptions', icon: 'prescriptions' },
    { label: 'Lab Reports', href: '/portal/laboratory', icon: 'lab' },
    { label: 'Billing', href: '/portal/billing', icon: 'billing' },
    { label: 'Payments', href: '/portal/payments', icon: 'payments' },
    { label: 'Notifications', href: '/portal/notifications', icon: 'notifications' },
    { label: 'Profile', href: '/portal/profile', icon: 'profile' },
  ],
};

export function getHomeRouteForRole(role: UserRole): string {
  return ROLE_HOME_ROUTE[role] ?? '/login';
}
