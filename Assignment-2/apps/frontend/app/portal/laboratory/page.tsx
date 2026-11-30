'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { DownloadCloud } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem } from '@/lib/types';

export default function PatientLaboratoryPage() {
  const { showToast } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  const loadData = useCallback(async (nextPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: LabOrderItem[]; total: number }>(`/lab-orders?page=${nextPage}&pageSize=${pageSize}`);
      setOrders(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load laboratory reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function downloadReport(resultId: string) {
    try {
      const { blob, fileName } = await apiDownloadBlob(`/lab-results/${resultId}/report`);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to download the approved laboratory report.', 'error');
    }
  }

  const columns: TableColumn<LabOrderItem>[] = [
    {
      key: 'test',
      header: 'Investigation Test',
      render: (o) => (
        <div className="space-y-2">
          {o.tests.map((test) => (
            <div key={test.id}>
              <p className="font-medium text-[#172B45]">{test.labTest.name}</p>
              {test.results.map((result) => (
                <div key={result.id} className="mt-1 text-xs text-[#64748B]">
                  {result.observations.map((observation) => (
                    <p key={observation.id}>
                      {observation.analyteName}: {observation.valueText ?? observation.valueNumeric ?? '—'}{observation.unit ? ` ${observation.unit}` : ''}
                    </p>
                  ))}
                  {result.attachments?.map((attachment) => (
                    <button key={attachment.id} type="button" onClick={() => void downloadReport(result.id)} className="mt-1 inline-flex items-center gap-1 text-[#1266B1] hover:underline">
                      <DownloadCloud className="h-3.5 w-3.5" /> Download {attachment.originalFileName}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ))}
          {!o.tests.some((test) => test.results.length > 0) && <span className="text-xs text-[#64748B]">No approved results released</span>}
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Ordered Date',
      render: (o) => <span className="text-xs">{formatDate(o.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Diagnostic Status',
      render: (o) => <StatusBadge status={o.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Laboratory Diagnostics</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Pathology investigations, specimen status, and verified lab reports</p>
        </div>

        {loading && <LoadingState label="Loading laboratory records..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Diagnostic Investigations (${total})`}>
            <DataTable
              columns={columns}
              rows={orders}
              rowKey={(o) => o.id}
              emptyTitle="No lab reports found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
