'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, UploadCloud, FileText } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem, LabOrderTestItem, LabResultItem } from '@/lib/types';

type RejectionTarget = { orderId: string; test: LabOrderTestItem; result: LabResultItem };

export default function LabTechnicianApprovalsPage() {
  const { showToast, user } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [rejectionTarget, setRejectionTarget] = useState<RejectionTarget | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const pageSize = 15;

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: LabOrderItem[]; total: number }>(
        `/lab-orders?status=RESULTS_UPLOADED&page=${p}&pageSize=${pageSize}`
      );
      setOrders(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load report approvals.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(1);
  }, []);

  async function handleReview(orderId: string, test: LabOrderTestItem, status: 'APPROVED' | 'REJECTED', reason?: string) {
    if (!user?.canApproveLabReports) {
      showToast('Laboratory report approval permission is required.', 'error');
      return;
    }
    if (status === 'REJECTED' && !reason?.trim()) {
      showToast('A rejection reason is required.', 'error');
      return;
    }
    setReviewing(true);
    try {
      await apiRequest(`/lab-orders/${orderId}/tests/${test.id}/results/latest/review`, {
        method: 'PATCH',
        body: { status, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
      });
      showToast(status === 'APPROVED' ? 'Lab report signed and approved.' : 'Lab result rejected.');
      setRejectionTarget(null);
      setRejectionReason('');
      await loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Laboratory review failed.', 'error');
    } finally {
      setReviewing(false);
    }
  }

  function submitRejection(e: React.FormEvent) {
    e.preventDefault();
    if (rejectionTarget) void handleReview(rejectionTarget.orderId, rejectionTarget.test, 'REJECTED', rejectionReason);
  }

  async function handleUploadReport(resultId: string, file: File) {
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('file', file);
      await apiRequest(`/lab-results/${resultId}/attachments`, {
        method: 'POST',
        body: formData,
        isFormData: true,
      });
      showToast('PDF report attached to lab result.');
      await loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Report upload failed.', 'error');
    }
  }

  const columns: TableColumn<LabOrderItem>[] = [
    {
      key: 'id',
      header: 'Order #',
      render: (o) => <span className="font-mono text-xs font-semibold text-[#172B45]">#{o.id.slice(0, 8)}</span>,
    },
    {
      key: 'test',
      header: 'Diagnostics',
      render: (o) => (
        <div className="space-y-2 text-xs">
          {o.tests.map((test) => {
            const result = test.results[0];
            return (
              <div key={test.id}>
                <p className="font-semibold">{test.labTest.name}</p>
                <p className="text-[#64748B]">{result ? `Revision ${result.revision} · ${result.status}` : test.status}</p>
              </div>
            );
          })}
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Completed At',
      render: (o) => <span className="text-xs">{formatDate(o.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: 'actions',
      header: 'Review &amp; Sign',
      render: (o) => {
        return (
          <div className="space-y-2">
            {o.tests.map((test) => {
              const result = test.results[0];
              if (!result || result.status !== 'SUBMITTED') return null;
              if (!user?.canApproveLabReports) {
                return <p key={test.id} className="text-xs text-[#E9A23B]">Approval capability required</p>;
              }
              if (result.uploadedByUserId === user.id) {
                return <p key={test.id} className="text-xs text-[#E9A23B]">A different technician must review this result</p>;
              }
              return (
                <div key={test.id} className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleReview(o.id, test, 'APPROVED')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#20A36B] hover:underline disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => { setRejectionTarget({ orderId: o.id, test, result }); setRejectionReason(''); }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC5555] hover:underline disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline">
                    <UploadCloud className="h-3.5 w-3.5" /> Attach Report
                    <input
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadReport(result.id, file);
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        );
      },
    },
  ];

  return (
    <AppShell allowedRoles={['LAB_TECHNICIAN']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Report Quality &amp; Approvals</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Authorize and sign-off laboratory diagnostic reports for doctors and patients</p>
        </div>

        {loading && <LoadingState label="Loading approval queue..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Reports Awaiting Review (${total})`}>
            <DataTable
              columns={columns}
              rows={orders}
              rowKey={(o) => o.id}
              emptyTitle="No reports awaiting sign-off"
              emptyDescription="All completed laboratory investigations have been approved."
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>
      <ModalDialog open={Boolean(rejectionTarget)} title="Reject Laboratory Result" onClose={() => {
        setRejectionTarget(null);
        setRejectionReason('');
      }}>
        <form onSubmit={submitRejection} className="space-y-4">
          <p className="text-xs text-[#64748B]">
            Rejection reason for {rejectionTarget?.test.labTest.name} is required and will be retained in the review history.
          </p>
          <div>
            <label htmlFor="lab-rejection-reason" className="mb-1 block text-xs font-semibold text-[#64748B]">Reason <span className="text-[#DC5555]">*</span></label>
            <textarea
              id="lab-rejection-reason"
              required
              minLength={1}
              maxLength={500}
              rows={3}
              className="mc-textarea w-full"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <button type="button" disabled={reviewing} onClick={() => setRejectionTarget(null)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
            <button type="submit" disabled={reviewing || !rejectionReason.trim()} className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">
              {reviewing ? 'Submitting...' : 'Reject Result'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
