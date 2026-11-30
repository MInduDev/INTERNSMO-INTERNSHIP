'use client';

import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem } from '@/lib/types';

const STATUS_TABS = ['All', 'PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] as const;

export default function DoctorAppointmentsPage() {
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>('All');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      if (tab !== 'All') params.set('status', tab);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<{ items: AppointmentItem[]; total: number }>(`/appointments?${params}`);
      setAppointments(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { setPage(1); void load(1); }, [tab, search]);

  async function updateStatus(id: string, status: string) {
    try {
      await apiRequest(`/appointments/${id}/status`, { method: 'PATCH', body: { status } });
      void load(page);
    } catch (err: unknown) {
      console.error('Status update failed:', err);
    }
  }

  const columns: TableColumn<AppointmentItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => <span className="font-medium">{a.patient ? fullName(a.patient.user) : '—'}</span>,
    },
    { key: 'time', header: 'Scheduled At', render: (a) => <span className="text-xs">{formatDateTime(a.startAt)}</span> },
    { key: 'dept', header: 'Department', render: (a) => <span className="text-xs">{a.department?.name ?? '—'}</span> },
    { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
    {
      key: 'action',
      header: 'Action',
      render: (a) => (
        <div className="flex items-center gap-2">
          {(a.status === 'CONFIRMED' || a.status === 'PENDING') && (
            <button
              type="button"
              onClick={() => updateStatus(a.id, 'IN_PROGRESS')}
              className="text-xs font-semibold text-[#1266B1] hover:underline"
            >
              Start
            </button>
          )}
          {a.status === 'IN_PROGRESS' && (
            <Link href={`/doctor/encounters/${a.id}`} className="text-xs font-semibold text-[#1266B1] hover:underline">
              Open EMR →
            </Link>
          )}
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Appointments</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Your appointment schedule and patient queue</p>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2">
          {STATUS_TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                tab === t
                  ? 'border-[#1266B1] bg-[#1266B1] text-white shadow-md'
                  : 'border-[#E1EAF3] bg-white text-[#172B45] hover:border-[#1266B1]'
              }`}
            >
              {t === 'IN_PROGRESS' ? 'In Progress' : t.charAt(0) + t.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient name…" className="mc-input w-full pl-9" />
        </div>

        {loading && <LoadingState label="Loading appointments…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Appointments (${total})`}>
            <DataTable columns={columns} rows={appointments} rowKey={(a) => a.id} emptyTitle="No appointments found" />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
