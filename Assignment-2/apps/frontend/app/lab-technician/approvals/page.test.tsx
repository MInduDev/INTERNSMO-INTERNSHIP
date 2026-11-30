import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import type { LabOrderItem } from '@/lib/types';
import LabTechnicianApprovalsPage from './page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'reviewer-1', canApproveLabReports: true }, showToast: vi.fn() }),
}));
vi.mock('@/lib/api', () => ({ apiRequest: vi.fn() }));

const apiRequestMock = vi.mocked(apiRequest);
const order: LabOrderItem = {
  id: 'order-1',
  medicalRecordId: 'record-1',
  appointmentId: 'appointment-1',
  patientId: 'patient-1',
  orderedByUserId: 'doctor-1',
  sampleIdentifier: 'SAMPLE-1',
  sampleCollectedAt: '2026-11-27T09:00:00.000Z',
  status: 'RESULTS_UPLOADED',
  createdAt: '2026-11-27T08:00:00.000Z',
  tests: [{
    id: 'order-test-1',
    labTestId: 'catalogue-test-1',
    lineNumber: 1,
    status: 'PROCESSING',
    labTest: { id: 'catalogue-test-1', code: 'CBC', name: 'Complete blood count', testType: 'HEMATOLOGY', price: 250, isActive: true },
    results: [{
      id: 'result-1',
      orderTestId: 'order-test-1',
      revision: 1,
      status: 'SUBMITTED',
      uploadedByUserId: 'uploader-1',
      reviewedByUserId: null,
      submittedAt: '2026-11-27T10:00:00.000Z',
      approvedAt: null,
      observations: [],
    }],
  }],
};

describe('Lab technician approvals page', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ items: [order], total: 1 });
  });

  it('reviews the LabOrderTest using the backend status DTO', async () => {
    render(<LabTechnicianApprovalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/order-test-1/results/latest/review',
      { method: 'PATCH', body: { status: 'APPROVED' } },
    ));
    expect(apiRequestMock).not.toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/result-1/results/latest/review',
      expect.anything(),
    );
  });

  it('requires and submits a rejection reason', async () => {
    render(<LabTechnicianApprovalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'Observation is incomplete' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject Result' }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders/order-1/tests/order-test-1/results/latest/review',
      { method: 'PATCH', body: { status: 'REJECTED', reason: 'Observation is incomplete' } },
    ));
  });
});
