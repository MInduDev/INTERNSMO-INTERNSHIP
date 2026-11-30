'use client';

import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDate, fullName, getInitials } from '@/lib/format';

interface PatientListItem {
  id: string;
  user: { firstName: string; lastName: string };
  dateOfBirth: string | null;
  createdAt: string;
}

export default function DoctorPatientsPage() {
  const [patients, setPatients] = useState<PatientListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: Array<{ patient: PatientListItem }>; total: number }>('/appointments?page=1&pageSize=100');
      const uniquePatients = new Map<string, PatientListItem>();
      for (const a of res.items ?? []) {
        if (a.patient && !uniquePatients.has(a.patient.id)) {
          uniquePatients.set(a.patient.id, a.patient);
        }
      }
      const list = Array.from(uniquePatients.values());
      const query = search.trim().toLowerCase();
      const filtered = query
        ? list.filter(
            (pt) =>
              pt.user?.firstName?.toLowerCase().includes(query) ||
              pt.user?.lastName?.toLowerCase().includes(query)
          )
        : list;
      setTotal(filtered.length);
      const start = (p - 1) * pageSize;
      setPatients(filtered.slice(start, start + pageSize));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load patients.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { setPage(1); void load(1); }, [search]);

  function calcAge(dob: string | null): string {
    if (!dob) return '—';
    const diff = Date.now() - new Date(dob).getTime();
    const age = Math.floor(diff / (365.25 * 24 * 3600 * 1000));
    return `${age}y`;
  }

  const columns: TableColumn<PatientListItem>[] = [
    {
      key: 'name',
      header: 'Patient',
      render: (p) => (
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAF3FC] text-xs font-bold text-[#1266B1]">
            {getInitials(p.user.firstName, p.user.lastName)}
          </span>
          <span className="font-medium text-[#172B45]">{fullName(p.user)}</span>
        </div>
      ),
    },
    { key: 'age', header: 'Age', render: (p) => <span className="text-xs">{calcAge(p.dateOfBirth)}</span> },
    { key: 'registered', header: 'Registered', render: (p) => <span className="text-xs">{formatDate(p.createdAt)}</span> },
    {
      key: 'action',
      header: 'Action',
      render: (p) => (
        <Link href={`/doctor/patients/${p.id}`} className="text-xs font-semibold text-[#1266B1] hover:underline">
          View Profile →
        </Link>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Patients &amp; EMR</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Search and access patient medical records</p>
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or ID…" className="mc-input w-full pl-9" />
        </div>

        {loading && <LoadingState label="Loading patients…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Patients (${total})`}>
            <DataTable columns={columns} rows={patients} rowKey={(p) => p.id} emptyTitle="No patients found" />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
