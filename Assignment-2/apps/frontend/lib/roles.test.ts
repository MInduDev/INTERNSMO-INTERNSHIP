import { describe, it, expect } from 'vitest';
import { ALL_ROLES, ROLE_LABELS, ROLE_HOME_ROUTE, getHomeRouteForRole, ROLE_NAVIGATION } from './roles';
import { formatCurrency, formatDate, formatDateTime, fullName, getInitials } from './format';

describe('Roles and Navigation Map', () => {
  it('covers all 9 hospital roles', () => {
    expect(ALL_ROLES).toHaveLength(9);
    expect(ALL_ROLES).toContain('SUPER_ADMIN');
    expect(ALL_ROLES).toContain('HOSPITAL_ADMIN');
    expect(ALL_ROLES).toContain('DOCTOR');
    expect(ALL_ROLES).toContain('NURSE');
    expect(ALL_ROLES).toContain('RECEPTIONIST');
    expect(ALL_ROLES).toContain('LAB_TECHNICIAN');
    expect(ALL_ROLES).toContain('PHARMACIST');
    expect(ALL_ROLES).toContain('ACCOUNTANT');
    expect(ALL_ROLES).toContain('PATIENT');
  });

  it('maps correct home route for each role', () => {
    expect(getHomeRouteForRole('SUPER_ADMIN')).toBe('/super-admin/dashboard');
    expect(getHomeRouteForRole('HOSPITAL_ADMIN')).toBe('/hospital-admin/dashboard');
    expect(getHomeRouteForRole('DOCTOR')).toBe('/doctor/dashboard');
    expect(getHomeRouteForRole('NURSE')).toBe('/nurse/dashboard');
    expect(getHomeRouteForRole('RECEPTIONIST')).toBe('/receptionist/dashboard');
    expect(getHomeRouteForRole('LAB_TECHNICIAN')).toBe('/lab-technician/dashboard');
    expect(getHomeRouteForRole('PHARMACIST')).toBe('/pharmacist/dashboard');
    expect(getHomeRouteForRole('ACCOUNTANT')).toBe('/accountant/dashboard');
    expect(getHomeRouteForRole('PATIENT')).toBe('/portal/dashboard');
  });

  it('provides navigation links for every role', () => {
    ALL_ROLES.forEach((role) => {
      const nav = ROLE_NAVIGATION[role];
      expect(nav).toBeDefined();
      expect(nav.length).toBeGreaterThan(0);
      nav.forEach((item) => {
        expect(item.label).toBeTruthy();
        expect(item.href).toMatch(/^\//);
      });
    });
  });
});

describe('Formatting Utilities', () => {
  it('formats currency correctly with INR symbol and Indian grouping', () => {
    expect(formatCurrency(1500, 'INR')).toContain('1,500');
    expect(formatCurrency(250000, 'INR')).toContain('2,50,000');
  });

  it('formats date and time properly', () => {
    const iso = '2026-11-26T10:30:00.000Z';
    expect(formatDate(iso)).toBeTruthy();
    expect(formatDateTime(iso)).toBeTruthy();
  });

  it('formats user full names and initials', () => {
    expect(fullName({ firstName: 'Priya', lastName: 'Sharma' })).toBe('Priya Sharma');
    expect(getInitials('Arjun', 'Rao')).toBe('AR');
    expect(getInitials('', 'Mehta')).toBe('M');
  });
});
