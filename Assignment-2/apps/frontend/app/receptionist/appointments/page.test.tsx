import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import ReceptionistAppointmentsPage from './page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ showToast: vi.fn() }) }));
vi.mock('@/lib/api', () => ({ apiRequest: vi.fn() }));

const apiRequestMock = vi.mocked(apiRequest);

const appointment = {
  id: 'appointment-1',
  hospitalId: 'hospital-1',
  doctorId: 'doctor-1',
  patientId: 'patient-1',
  departmentId: 'department-1',
  startAt: '2026-12-01T04:30:00.000Z',
  endAt: '2026-12-01T05:00:00.000Z',
  scheduledTimezone: 'Asia/Kolkata',
  status: 'PENDING' as const,
  isEmergency: false,
  cancellationReason: null,
  createdAt: '2026-11-27T10:00:00.000Z',
  doctor: { id: 'doctor-1', specialization: 'General Medicine', user: { firstName: 'Ada', lastName: 'Doctor' } },
  patient: { id: 'patient-1', user: { firstName: 'Sam', lastName: 'Patient' } },
  department: { id: 'department-1', name: 'General Medicine' },
};

describe('Receptionist appointments page', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ items: [], total: 0 });
  });

  it('loads appointments with supported pagination only and has no unsupported search control', async () => {
    render(<ReceptionistAppointmentsPage />);

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith('/appointments?page=1&pageSize=15'));
    expect(screen.queryByPlaceholderText(/search patient appointments/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('loads availability and submits the supported reschedule contract', async () => {
    const slot = {
      startAt: '2026-12-02T03:30:00.000Z',
      endAt: '2026-12-02T04:00:00.000Z',
      timezone: 'Asia/Kolkata',
      startOffsetMinutes: 330,
      endOffsetMinutes: 330,
    };
    apiRequestMock.mockImplementation(async (path) => {
      if (path === '/appointments?page=1&pageSize=15') return { items: [appointment], total: 1 };
      if (path.startsWith('/appointments/availability?')) return [slot];
      return undefined;
    });

    render(<ReceptionistAppointmentsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /reschedule/i }));

    const dateInput = await screen.findByLabelText('Appointment date');
    fireEvent.change(dateInput, { target: { value: '2026-12-02' } });
    const timeSelect = await screen.findByLabelText('Available time');
    await waitFor(() => expect(timeSelect.querySelectorAll('option')).toHaveLength(2));
    fireEvent.change(timeSelect, { target: { value: slot.startAt } });
    fireEvent.change(screen.getByLabelText('Reason (optional)'), { target: { value: 'Patient requested a new time' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reschedule' }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/appointments/appointment-1/reschedule',
      {
        method: 'PATCH',
        body: {
          doctorId: 'doctor-1',
          departmentId: 'department-1',
          startAt: slot.startAt,
          endAt: slot.endAt,
          reason: 'Patient requested a new time',
        },
      },
    ));
  });
});
