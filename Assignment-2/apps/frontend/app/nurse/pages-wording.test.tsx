import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/lib/api';
import NurseDashboardPage from './dashboard/page';
import NurseRecordsPage from './records/page';

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { hospitalId: 'hospital-1', firstName: 'Nurse', lastName: 'Test' } }),
}));
vi.mock('@/lib/api', () => ({ apiRequest: vi.fn() }));

const apiRequestMock = vi.mocked(apiRequest);

describe('Nurse page wording', () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue([]);
  });

  it('shows the implemented Phase 2 nurse workflows on the dashboard', async () => {
    apiRequestMock.mockResolvedValue({ unreadCount: 0 });
    render(<NurseDashboardPage />);

    expect(await screen.findByText('Active Nursing Workflows')).toBeInTheDocument();
    expect(screen.queryByText(/pending owner decision OD-NURSE/)).not.toBeInTheDocument();
    expect(screen.queryByText(/OD-02 through OD-05/)).not.toBeInTheDocument();
  });

  it('shows assigned-patient and vitals workflows', () => {
    render(<NurseRecordsPage />);

    expect(screen.getByRole('heading', { name: 'Patient Records' })).toBeInTheDocument();
    expect(screen.getByText(/Read-only records require a known Patient UUID/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter known Patient UUID')).toBeInTheDocument();
    expect(screen.getAllByText('Record Vitals').length).toBeGreaterThan(0);
    expect(screen.getByText('Medication Administration')).toBeInTheDocument();
    expect(screen.queryByText(/Patient Directory/)).not.toBeInTheDocument();
    expect(screen.queryByText(/pending owner decision OD-NURSE-03/)).not.toBeInTheDocument();
  });
});
