'use client';

import React, { useEffect, useState } from 'react';
import { Play, Send, UploadCloud } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem, LabOrderTestItem, LabResultItem } from '@/lib/types';

type ResultTarget = { order: LabOrderItem; test: LabOrderTestItem };

export default function LabTechnicianOrdersPage() {
  const { showToast, user } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [resultTarget, setResultTarget] = useState<ResultTarget | null>(null);
  const [resultText, setResultText] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [savedResultId, setSavedResultId] = useState('');
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [workflowError, setWorkflowError] = useState('');
  const pageSize = 15;

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      const res = await apiRequest<{ items: LabOrderItem[]; total: number }>(`/lab-orders?${params}`);
      setOrders(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load laboratory orders.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(1);
  }, []);

  async function startProcessing(order: LabOrderItem, test: LabOrderTestItem) {
    try {
      await apiRequest(`/lab-orders/${order.id}/tests/${test.id}/process`, { method: 'PATCH' });
      showToast(`${test.labTest.name} processing started.`);
      await loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to start laboratory processing.', 'error');
    }
  }

  function openResultEditor(order: LabOrderItem, test: LabOrderTestItem) {
    const latest = test.results[0];
    setResultTarget({ order, test });
    setResultText(latest?.observations.map((observation) => observation.valueText ?? String(observation.valueNumeric ?? '')).join('\n') ?? '');
    setRevisionReason('');
    setSavedResultId(latest?.status === 'DRAFT' && latest.uploadedByUserId === user?.id ? latest.id : '');
    setReportFile(null);
    setWorkflowError('');
  }

  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!resultTarget) return;
    if (!resultText.trim()) {
      setWorkflowError('Enter an observation before saving the result.');
      return;
    }
    const latest = resultTarget.test.results[0];
    if ((latest?.status === 'APPROVED' || latest?.status === 'REJECTED') && !revisionReason.trim()) {
      setWorkflowError('A reason is required to create a corrected result revision.');
      return;
    }
    setSubmitting(true);
    setWorkflowError('');
    try {
      const result = await apiRequest<LabResultItem>(`/lab-orders/${resultTarget.order.id}/tests/${resultTarget.test.id}/results`, {
        method: 'POST',
        body: {
          initialStatus: 'DRAFT',
          ...(revisionReason.trim() ? { revisionReason: revisionReason.trim() } : {}),
          observations: [
            {
              analyteCode: 'DIAG_OBS',
              analyteName: resultTarget.test.labTest.name,
              valueText: resultText,
            },
          ],
        },
      });
      setSavedResultId(result.id);
      showToast('Laboratory result draft saved.');
      await loadData(page);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save laboratory result.';
      setWorkflowError(message);
      showToast(message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadReport() {
    if (!savedResultId || !reportFile) return;
    setUploading(true);
    setWorkflowError('');
    try {
      const formData = new FormData();
      formData.append('file', reportFile);
      await apiRequest(`/lab-results/${savedResultId}/attachments`, {
        method: 'POST',
        body: formData,
        isFormData: true,
      });
      setReportFile(null);
      showToast('Private PDF report uploaded.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to upload the PDF report.';
      setWorkflowError(message);
      showToast(message, 'error');
    } finally {
      setUploading(false);
    }
  }

  async function submitResult() {
    if (!resultTarget || !savedResultId) return;
    setSubmitting(true);
    setWorkflowError('');
    try {
      await apiRequest(`/lab-orders/${resultTarget.order.id}/tests/${resultTarget.test.id}/results/latest/submit`, { method: 'POST' });
      showToast('Laboratory result submitted for independent review.');
      setResultTarget(null);
      setSavedResultId('');
      setReportFile(null);
      await loadData(page);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to submit laboratory result.';
      setWorkflowError(message);
      showToast(message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const columns: TableColumn<LabOrderItem>[] = [
    {
      key: 'id',
      header: 'Order #',
      render: (o) => <span className="font-mono text-xs font-semibold text-[#172B45]">#{o.id.slice(0, 8)}</span>,
    },
    {
      key: 'tests',
      header: 'Requested Tests',
      render: (o) => (
        <div className="space-y-2 text-xs">
          {o.tests.map((test) => (
            <div key={test.id}>
              <p className="font-semibold">{test.labTest.name}</p>
              <p className="text-[#64748B]">{test.status}{test.results[0] ? ` · ${test.results[0].status} (rev. ${test.results[0].revision})` : ''}</p>
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'sample',
      header: 'Specimen ID',
      render: (o) => <span className="font-mono text-xs text-[#64748B]">{o.sampleIdentifier || 'Pending collection'}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      render: (o) => <span className="text-xs">{formatDate(o.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: 'actions',
      header: 'Action',
      render: (o) => (
        <div className="space-y-2">
          {o.tests.map((test) => {
            const latest = test.results[0];
            if (test.status === 'PENDING' && o.sampleCollectedAt) {
              return (
                <button key={test.id} type="button" onClick={() => void startProcessing(o, test)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline">
                  <Play className="h-3.5 w-3.5" /> Start {test.labTest.name}
                </button>
              );
            }
            if (test.status === 'PROCESSING' && (!latest || latest.status === 'APPROVED' || latest.status === 'REJECTED')) {
              return (
                <button key={test.id} type="button" onClick={() => openResultEditor(o, test)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline">
                  <UploadCloud className="h-3.5 w-3.5" /> {latest ? 'Correct result' : 'Enter result'}
                </button>
              );
            }
            if (latest?.status === 'DRAFT' && latest.uploadedByUserId === user?.id) {
              return (
                <button key={test.id} type="button" onClick={() => openResultEditor(o, test)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline">
                  <Send className="h-3.5 w-3.5" /> Continue draft
                </button>
              );
            }
            if (latest?.status === 'DRAFT') {
              return <p key={test.id} className="text-xs text-[#E9A23B]">Draft owned by another technician</p>;
            }
            return null;
          })}
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['LAB_TECHNICIAN']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Laboratory Worklist</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Enter test observations, diagnostic findings and generate reports</p>
        </div>

        {loading && <LoadingState label="Loading worklist orders..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Lab Orders (${total})`}>
            <DataTable
              columns={columns}
              rows={orders}
              rowKey={(o) => o.id}
              emptyTitle="No orders in laboratory queue"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog
        open={Boolean(resultTarget)}
        title={`Enter Results - ${resultTarget?.test.labTest.name ?? ''}`}
        onClose={() => {
          setResultTarget(null);
          setSavedResultId('');
          setReportFile(null);
          setWorkflowError('');
        }}
      >
        <form onSubmit={handleSaveDraft} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Diagnostic Test</label>
            <p className="font-medium text-[#172B45]">{resultTarget?.test.labTest.name}</p>
          </div>
          <div>
            <label htmlFor="lab-observation" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Observation <span className="text-[#DC5555]">*</span>
            </label>
            <textarea
              id="lab-observation"
              required
              rows={4}
              className="mc-textarea w-full"
              placeholder="e.g. Hemoglobin: 14.2 g/dL, WBC: 7,500 /uL, Platelets: 250,000 /uL. No abnormal morphology observed."
              value={resultText}
              onChange={(e) => setResultText(e.target.value)}
            />
          </div>
          {(resultTarget?.test.results[0]?.status === 'APPROVED' || resultTarget?.test.results[0]?.status === 'REJECTED') && (
            <div>
              <label htmlFor="revision-reason" className="mb-1 block text-xs font-semibold text-[#64748B]">Correction reason <span className="text-[#DC5555]">*</span></label>
              <textarea
                id="revision-reason"
                required
                maxLength={500}
                rows={2}
                className="mc-textarea w-full"
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
              />
            </div>
          )}
          {savedResultId && (
            <div className="space-y-2 rounded-xl border border-[#E1EAF3] p-3">
              <p className="text-xs font-semibold text-[#20A36B]">Draft saved. Attach an optional PDF before submitting.</p>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setReportFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs"
              />
              {reportFile && (
                <button type="button" disabled={uploading} onClick={() => void uploadReport()} className="mc-btn-secondary rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
                  {uploading ? 'Uploading PDF...' : 'Upload PDF'}
                </button>
              )}
            </div>
          )}
          {workflowError && <p role="alert" className="text-xs font-medium text-[#DC5555]">{workflowError}</p>}
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setResultTarget(null);
                setSavedResultId('');
                setReportFile(null);
              }}
              className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            {!savedResultId ? (
              <button type="submit" disabled={submitting} className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">
                {submitting ? 'Saving draft...' : 'Save Draft'}
              </button>
            ) : (
              <button type="button" disabled={submitting || uploading} onClick={() => void submitResult()} className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">
                {submitting ? 'Submitting...' : 'Submit for Review'}
              </button>
            )}
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
