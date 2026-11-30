import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import DoctorLabOrdersPage from './page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ showToast: vi.fn() }) }));
vi.mock('@/lib/api', () => ({
  apiRequest: vi.fn(),
  apiDownloadBlob: vi.fn(),
}));

const apiRequestMock = vi.mocked(apiRequest);

describe('Doctor lab orders page', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockImplementation(async (path) => {
      if (path === '/lab-tests') {
        return [{ id: 'lab-test-1', code: 'CBC', name: 'Complete blood count', testType: 'HEMATOLOGY', price: 250, isActive: true }];
      }
      return { items: [], total: 0 };
    });
  });

  it('creates an order using the existing appointment, medical-record and test-ID DTO fields', async () => {
    render(<DoctorLabOrdersPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'New Lab Order' }));
    fireEvent.change(screen.getByLabelText(/appointment id/i), { target: { value: 'appointment-1' } });
    fireEvent.change(screen.getByLabelText(/medical record id/i), { target: { value: 'record-1' } });
    fireEvent.click(await screen.findByLabelText(/complete blood count/i));
    fireEvent.click(screen.getByRole('button', { name: 'Place Order' }));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      '/lab-orders',
      {
        method: 'POST',
        body: {
          appointmentId: 'appointment-1',
          medicalRecordId: 'record-1',
          labTestIds: ['lab-test-1'],
        },
      },
    ));
  });
});
