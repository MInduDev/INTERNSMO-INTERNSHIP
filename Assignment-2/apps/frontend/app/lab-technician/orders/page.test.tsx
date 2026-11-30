import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import type { LabOrderItem } from '@/lib/types';
import LabTechnicianOrdersPage from './page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'technician-1' }, showToast: vi.fn() }),
}));
vi.mock('@/lib/api', () => ({ apiRequest: vi.fn() }));

const apiRequestMock = vi.mocked(apiRequest);
const worklist = '/lab-orders?page=1&pageSize=15';
const order: LabOrderItem = {
  id: 'order-1',
  medicalRecordId: 'record-1',
  appointmentId: 'appointment-1',
  patientId: 'patient-1',
  orderedByUserId: 'doctor-1',
  sampleIdentifier: 'SAMPLE-1',
  sampleCollectedAt: '2026-11-27T09:00:00.000Z',
  status: 'PROCESSING',
  createdAt: '2026-11-27T08:00:00.000Z',
  tests: [{
    id: 'order-test-1',
    labTestId: 'catalogue-test-1',
    lineNumber: 1,
    status: 'PROCESSING',
    labTest: { id: 'catalogue-test-1', code: 'CBC', name: 'Complete blood count', testType: 'HEMATOLOGY', price: 250, isActive: true },
    results: [],
  }],
};

describe('Lab technician orders page', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockImplementation(async (path) => {
      if (path === worklist) return { items: [order], total: 1 };
      return undefined;
    });
  });

  it('saves and submits a draft against the LabOrderTest route', async () => {
    apiRequestMock.mockImplementation(async (path) => {
      if (path === worklist) return { items: [order], total: 1 };
      if (path === '/lab-orders/order-1/tests/order-test-1/results') return { id: 'result-1' };
      return undefined;
    });

    render(<LabTechnicianOrdersPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter result' }));
    fireEvent.change(screen.getByLabelText(/observation/i), { target: { value: 'Within reference range' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/order-test-1/results',
      {
        method: 'POST',
        body: {
          initialStatus: 'DRAFT',
          observations: [{ analyteCode: 'DIAG_OBS', analyteName: 'Complete blood count', valueText: 'Within reference range' }],
        },
      },
    ));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for Review' }));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/order-test-1/results/latest/submit',
      { method: 'POST' },
    ));
  });

  it('starts processing with the LabOrderTest identifier only after sample collection', async () => {
    apiRequestMock.mockImplementation(async (path) => {
      if (path === worklist) return { items: [{ ...order, tests: [{ ...order.tests[0], status: 'PENDING' }] }], total: 1 };
      return undefined;
    });

    render(<LabTechnicianOrdersPage />);
    fireEvent.click(await screen.findByRole('button', { name: /start complete blood count/i }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/order-test-1/process',
      { method: 'PATCH' },
    ));
  });
});
