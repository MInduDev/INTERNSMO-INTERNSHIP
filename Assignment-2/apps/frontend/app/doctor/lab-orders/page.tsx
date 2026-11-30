'use client';

import React, { useEffect, useState } from 'react';
import { DownloadCloud, Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem, LabTestCatalogueItem } from '@/lib/types';

const STATUS_TABS = ['All', 'ORDERED', 'SAMPLE_COLLECTED', 'PROCESSING', 'RESULTS_UPLOADED', 'APPROVED'] as const;

export default function DoctorLabOrdersPage() {
  const { showToast } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>('All');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [catalogue, setCatalogue] = useState<LabTestCatalogueItem[]>([]);
  const [catalogueError, setCatalogueError] = useState('');
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ appointmentId: '', medicalRecordId: '', testIds: [] as string[] });
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      if (tab !== 'All') params.set('status', tab);
      const res = await apiRequest<{ items: LabOrderItem[]; total: number }>(`/lab-orders?${params}`);
      setOrders(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load lab orders.');
    } finally {
      setLoading(false);
    }
  }

  async function loadCatalogue() {
    setCatalogueError('');
    setCatalogueLoading(true);
    try {
      const res = await apiRequest<LabTestCatalogueItem[]>('/lab-tests');
      setCatalogue(Array.isArray(res) ? res : []);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load the laboratory catalogue.';
      setCatalogueError(message);
      showToast(message, 'error');
    } finally {
      setCatalogueLoading(false);
    }
  }

  useEffect(() => { setPage(1); void load(1); }, [tab]);

  async function handleOrder(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const labTestIds = form.testIds.filter(Boolean);
      if (!labTestIds.length) throw new Error('Select at least one laboratory test.');
      await apiRequest('/lab-orders', {
        method: 'POST',
        body: {
          appointmentId: form.appointmentId,
          medicalRecordId: form.medicalRecordId,
          labTestIds,
        },
      });
      showToast('Lab order placed.');
      setShowModal(false);
      setForm({ appointmentId: '', medicalRecordId: '', testIds: [] });
      void load(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to place lab order.', 'error');
    } finally {
      setSaving(false);
    }
  }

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
    { key: 'id', header: 'Order', render: (o) => <span className="font-mono text-xs text-[#64748B]">#{o.id.slice(0, 8)}</span> },
    { key: 'tests', header: 'Tests', render: (o) => <span className="text-xs">{o.tests.map((t) => t.labTest.name).join(', ') || '—'}</span> },
    { key: 'date', header: 'Ordered', render: (o) => <span className="text-xs">{formatDate(o.createdAt)}</span> },
    { key: 'status', header: 'Status', render: (o) => <StatusBadge status={o.status} /> },
    {
      key: 'results',
      header: 'Verified results',
      render: (o) => (
        <div className="space-y-2 text-xs">
          {o.tests.flatMap((test) => test.results.map((result) => (
            <div key={result.id}>
              <p className="font-semibold">{test.labTest.name} · Revision {result.revision}</p>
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
          )))}
          {!o.tests.some((test) => test.results.length > 0) && <span className="text-[#64748B]">Not approved</span>}
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Lab Orders</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Laboratory tests ordered for your patients</p>
          </div>
          <button onClick={() => { setShowModal(true); void loadCatalogue(); }} className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs">
            <Plus className="h-4 w-4" /> New Lab Order
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2">
          {STATUS_TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                tab === t ? 'border-[#1266B1] bg-[#1266B1] text-white shadow-md' : 'border-[#E1EAF3] bg-white text-[#172B45] hover:border-[#1266B1]'
              }`}
            >
              {t === 'SAMPLE_COLLECTED' ? 'Sample Collected' : t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        {loading && <LoadingState label="Loading lab orders…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Lab Orders (${total})`}>
            <DataTable columns={columns} rows={orders} rowKey={(o) => o.id} emptyTitle="No lab orders found" />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title="New Lab Order" onClose={() => setShowModal(false)}>
        <form onSubmit={handleOrder} className="space-y-4">
          <div>
            <label htmlFor="lab-order-appointment-id" className="mb-1 block text-xs font-semibold text-[#64748B]">Appointment ID <span className="text-[#DC5555]">*</span></label>
            <input id="lab-order-appointment-id" required className="mc-input w-full font-mono" value={form.appointmentId} onChange={(e) => setForm((p) => ({ ...p, appointmentId: e.target.value }))} placeholder="In-progress appointment UUID" />
          </div>
          <div>
            <label htmlFor="lab-order-record-id" className="mb-1 block text-xs font-semibold text-[#64748B]">Medical Record ID <span className="text-[#DC5555]">*</span></label>
            <input id="lab-order-record-id" required className="mc-input w-full font-mono" value={form.medicalRecordId} onChange={(e) => setForm((p) => ({ ...p, medicalRecordId: e.target.value }))} placeholder="Medical record UUID" />
            <p className="mt-1 text-[11px] text-[#64748B]">From the active patient encounter in the EMR workspace.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Tests to Order <span className="text-[#DC5555]">*</span></label>
            {catalogueError ? (
              <div role="alert" className="flex items-center justify-between gap-3 text-xs text-[#DC5555]">
                <span>{catalogueError}</span>
                <button type="button" onClick={() => void loadCatalogue()} className="font-semibold underline">Retry</button>
              </div>
            ) : catalogueLoading ? (
              <p role="status" className="text-xs text-[#64748B]">Loading test catalogue...</p>
            ) : catalogue.length > 0 ? (
              <div className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-[#E1EAF3] p-2">
                {catalogue.map((test) => (
                  <label key={test.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[#F1F6FC]">
                    <input
                      type="checkbox"
                      checked={form.testIds.includes(test.id)}
                      onChange={(e) => {
                        setForm((p) => ({
                          ...p,
                          testIds: e.target.checked ? [...p.testIds, test.id] : p.testIds.filter((id) => id !== test.id),
                        }));
                      }}
                    />
                    <span className="text-xs font-medium">{test.name}</span>
                    <span className="ml-auto text-xs text-[#64748B]">₹{Number(test.price).toLocaleString('en-IN')}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">No active tests are available in this hospital catalogue yet.</p>
            )}
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
            <button type="submit" disabled={saving || catalogueLoading || Boolean(catalogueError) || form.testIds.length === 0} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50">
              {saving ? 'Ordering…' : 'Place Order'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
