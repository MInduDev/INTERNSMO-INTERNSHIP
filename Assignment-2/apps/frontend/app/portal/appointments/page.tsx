'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem } from '@/lib/types';

export default function PatientAppointmentsPage() {
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  const loadData = useCallback(async (nextPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: AppointmentItem[]; total: number }>(`/appointments?page=${nextPage}&pageSize=${pageSize}`);
      setAppointments(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const columns: TableColumn<AppointmentItem>[] = [
    {
      key: 'doctor',
      header: 'Consulting Doctor',
      render: (a) => <span className="font-medium text-[#172B45]">Dr. {a.doctor ? fullName(a.doctor.user) : '—'}</span>,
    },
    {
      key: 'dept',
      header: 'Department',
      render: (a) => <span className="text-xs">{a.department?.name ?? '—'}</span>,
    },
    {
      key: 'time',
      header: 'Time &amp; Date',
      render: (a) => <span className="text-xs">{formatDateTime(a.startAt)}</span>,
    },
    {
      key: 'status',
      header: 'Booking Status',
      render: (a) => <StatusBadge status={a.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">My Appointments</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Scheduled visits and clinical consultations</p>
          </div>
          <Link
            href="/portal/book-appointment"
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <CalendarPlus className="h-4 w-4" /> Book Appointment
          </Link>
        </div>

        {loading && <LoadingState label="Loading your appointments..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Visits (${total})`}>
            <DataTable
              columns={columns}
              rows={appointments}
              rowKey={(a) => a.id}
              emptyTitle="No appointments on file"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
