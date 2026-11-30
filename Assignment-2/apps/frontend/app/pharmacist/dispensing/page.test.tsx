import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import type { PrescriptionRecord } from '@/lib/types';
import PharmacistDispensingPage from './page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ showToast: vi.fn() }) }));
vi.mock('@/lib/api', () => ({ apiRequest: vi.fn() }));

const apiRequestMock = vi.mocked(apiRequest);

const prescription: PrescriptionRecord = {
  id: 'prescription-1',
  medicalRecordId: 'record-1',
  appointmentId: 'appointment-1',
  patientId: 'patient-1',
  doctorId: 'doctor-1',
  status: 'SIGNED',
  signedAt: '2026-11-27T10:00:00.000Z',
  createdAt: '2026-11-27T10:00:00.000Z',
  items: [{
    id: 'item-1',
    medicineId: 'medicine-1',
    lineNumber: 1,
    dosage: '500 mg',
    frequency: 'BD',
    durationDays: 5,
    specialInstructions: null,
    quantity: 10,
    quantityUnit: 'tablets',
    routeOfAdministration: null,
    refillsRemaining: 0,
    medicine: { id: 'medicine-1', name: 'Test Medicine', form: 'TABLET', strength: '500 mg' },
  }],
  patient: { user: { firstName: 'Test', lastName: 'Patient' } },
  doctor: { user: { firstName: 'Test', lastName: 'Doctor' } },
};

describe('Pharmacist dispensing page', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it('shows completion from the queue and disables repeat dispensing after a successful dispense', async () => {
    let dispensed = false;
    apiRequestMock.mockImplementation(async (path) => {
      if (path === '/pharmacy/prescriptions/prescription-1/dispense') {
        dispensed = true;
        return undefined;
      }
      return { items: [{ ...prescription, isDispensed: dispensed }], total: 1 };
    });

    render(<PharmacistDispensingPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Review & Dispense' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dispense Complete Prescription' }));

    await screen.findByText('Already dispensed');
    expect(screen.getByText('Dispensed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Already dispensed' })).toBeDisabled();
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/pharmacy/prescriptions/prescription-1/dispense',
      expect.objectContaining({ method: 'POST' }),
    ));
  });

  it('blocks dispensing when any line has no quantity and explains why', async () => {
    apiRequestMock.mockResolvedValue({
      items: [{
        ...prescription,
        items: [
          prescription.items[0],
          {
            ...prescription.items[0],
            id: 'item-2',
            medicineId: 'medicine-2',
            lineNumber: 2,
            quantity: null,
            medicine: { id: 'medicine-2', name: 'Another Medicine', form: 'CAPSULE', strength: null },
          },
        ],
      }],
      total: 1,
    });

    render(<PharmacistDispensingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review & Dispense' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('at least one prescription line has no quantity');
    expect(screen.getByRole('button', { name: 'Dispense Complete Prescription' })).toBeDisabled();
    expect(apiRequestMock).not.toHaveBeenCalledWith(
      '/pharmacy/prescriptions/prescription-1/dispense',
      expect.anything(),
    );
  });

  it('reuses the same idempotency key when retrying a failed dispense request', async () => {
    let dispenseAttempts = 0;
    apiRequestMock.mockImplementation(async (path) => {
      if (path === '/pharmacy/prescriptions/prescription-1/dispense') {
        dispenseAttempts += 1;
        if (dispenseAttempts === 1) throw new Error('Insufficient unexpired stock for Test Medicine');
        return undefined;
      }
      return { items: [{ ...prescription, isDispensed: dispenseAttempts > 1 }], total: 1 };
    });

    render(<PharmacistDispensingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review & Dispense' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dispense Complete Prescription' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient unexpired stock');

    fireEvent.click(screen.getByRole('button', { name: 'Dispense Complete Prescription' }));
    await screen.findByText('Already dispensed');

    const dispenseCalls = apiRequestMock.mock.calls.filter(([path]) => path === '/pharmacy/prescriptions/prescription-1/dispense');
    expect(dispenseCalls).toHaveLength(2);
    expect(dispenseCalls[0][1]?.body).toMatchObject({
      items: [{ prescriptionItemId: 'item-1' }],
      idempotencyKey: expect.any(String),
    });
    expect(dispenseCalls[1][1]?.body).toEqual(dispenseCalls[0][1]?.body);
  });
});
