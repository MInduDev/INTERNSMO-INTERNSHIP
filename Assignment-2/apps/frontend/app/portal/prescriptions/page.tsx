'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { PrescriptionRecord } from '@/lib/types';

export default function PatientPrescriptionsPage() {
  const { showToast } = useAuth();
  const [prescriptions, setPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  const loadData = useCallback(async (nextPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: PrescriptionRecord[]; total: number }>(`/prescriptions?page=${nextPage}&pageSize=${pageSize}`);
      setPrescriptions(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load prescriptions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleDownload(id: string) {
    try {
      const { blob, fileName } = await apiDownloadBlob(`/prescriptions/${id}/pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || `my-prescription-${id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Unable to download the prescription.', 'error');
    }
  }

  const columns: TableColumn<PrescriptionRecord>[] = [
    {
      key: 'date',
      header: 'Prescribed Date',
      render: (p) => <span className="font-medium text-[#172B45]">{formatDate(p.createdAt)}</span>,
    },
    {
      key: 'doctor',
      header: 'Prescribing Doctor',
      render: (p) => <span>Dr. {p.doctor ? `${p.doctor.user.firstName} ${p.doctor.user.lastName}` : '—'}</span>,
    },
    {
      key: 'items',
      header: 'Medications',
      render: (p) => <span className="text-xs text-[#64748B]">{p.items.length} prescribed</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: 'action',
      header: 'Download',
      render: (p) => (
        <button
          onClick={() => handleDownload(p.id)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline"
        >
          <Download className="h-3.5 w-3.5" /> PDF
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">My Prescriptions</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Doctor-signed medication orders and printable prescription sheets</p>
        </div>

        {loading && <LoadingState label="Loading your prescriptions..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Prescriptions (${total})`}>
            <DataTable
              columns={columns}
              rows={prescriptions}
              rowKey={(p) => p.id}
              emptyTitle="No prescriptions recorded"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
