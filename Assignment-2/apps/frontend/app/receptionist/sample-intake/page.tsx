'use client';

import React, { useEffect, useState } from 'react';
import { TestTube2, CheckCircle2, Clock, Search, Filter } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem } from '@/lib/types';

export default function ReceptionistSampleIntakePage() {
  const { showToast } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'ORDERED' | 'SAMPLE_COLLECTED'>('ORDERED');
  const [selectedOrder, setSelectedOrder] = useState<LabOrderItem | null>(null);
  const [sampleIdentifier, setSampleIdentifier] = useState('');
  const [specimenType, setSpecimenType] = useState('Venous Blood');
  const [containerId, setContainerId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const pageSize = 15;

  async function loadData(p = 1, status = statusFilter) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: LabOrderItem[]; total: number }>(
        `/lab-orders?status=${status}&page=${p}&pageSize=${pageSize}`
      );
      setOrders(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load lab sample queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(1, statusFilter);
  }, [statusFilter]);

  function openIntakeModal(order: LabOrderItem) {
    setSelectedOrder(order);
    const datePrefix = new Date().toISOString().slice(2, 10).replace(/-/g, '');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    setSampleIdentifier(`SMP-${datePrefix}-${randomSuffix}`);
    setContainerId(`TUBE-${randomSuffix}`);
    setSpecimenType('Venous Blood');
  }

  async function handleConfirmIntake(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrder) return;
    setSubmitting(true);
    try {
      const fullIdentifier = `${sampleIdentifier.trim()} [${specimenType}]`;
      await apiRequest(`/lab-orders/${selectedOrder.id}/collect`, {
        method: 'PATCH',
        body: {
          sampleIdentifier: fullIdentifier,
        },
      });
      showToast(`Specimen ${sampleIdentifier} registered and forwarded to pathology.`);
      setSelectedOrder(null);
      void loadData(page, statusFilter);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to register sample.', 'error');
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
      header: 'Requested Diagnostics',
      render: (o) => (
        <div>
          <span className="text-xs font-medium text-[#172B45]">{o.tests.map((t) => t.labTest.name).join(', ') || '—'}</span>
          {o.sampleIdentifier && (
            <p className="mt-0.5 font-mono text-[11px] text-[#1266B1]">Barcode: {o.sampleIdentifier}</p>
          )}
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
      header: 'Status',
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (o) => o.status === 'ORDERED' ? (
        <button
          onClick={() => openIntakeModal(o)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1266B1] bg-[#eff6ff] px-3 py-1.5 text-xs font-semibold text-[#1266B1] hover:bg-[#EAF3FC]"
        >
          <CheckCircle2 className="h-3.5 w-3.5" /> Sample Received
        </button>
      ) : (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#20A36B]">
          <CheckCircle2 className="h-3.5 w-3.5" /> Collected
        </span>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['RECEPTIONIST']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Diagnostic Sample Intake Desk</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Accept patient lab samples, attach barcode identifiers, and dispatch to laboratory</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setStatusFilter('ORDERED')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${statusFilter === 'ORDERED' ? 'bg-[#1266B1] text-white shadow-sm' : 'border border-[#E1EAF3] bg-white text-[#64748B] hover:bg-[#F1F6FC]'}`}
            >
              Awaiting Collection
            </button>
            <button
              onClick={() => setStatusFilter('SAMPLE_COLLECTED')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${statusFilter === 'SAMPLE_COLLECTED' ? 'bg-[#1266B1] text-white shadow-sm' : 'border border-[#E1EAF3] bg-white text-[#64748B] hover:bg-[#F1F6FC]'}`}
            >
              Already Collected
            </button>
          </div>
        </div>

        {loading && <LoadingState label="Loading intake queue..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page, statusFilter)} />}

        {!loading && !error && (
          <DashboardCard title={`${statusFilter === 'ORDERED' ? 'Awaiting Specimen Intake' : 'Collected Specimens'} (${total})`}>
            <DataTable
              columns={columns}
              rows={orders}
              rowKey={(o) => o.id}
              emptyTitle={statusFilter === 'ORDERED' ? 'No samples awaiting intake' : 'No collected specimens logged'}
              emptyDescription="All ordered laboratory diagnostics are accounted for."
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p, statusFilter); }} />
          </DashboardCard>
        )}

        {selectedOrder && (
          <ModalDialog
            open={Boolean(selectedOrder)}
            title="Register Specimen Collection"
            onClose={() => setSelectedOrder(null)}
          >
            <form onSubmit={handleConfirmIntake} className="space-y-4">
              <div className="rounded-xl border border-[#E1EAF3] bg-[#fafcff] p-3 text-xs">
                <p className="font-semibold text-[#172B45]">Order #{selectedOrder.id.slice(0, 8)}</p>
                <p className="mt-0.5 text-[#64748B]">Tests: {selectedOrder.tests.map((t) => t.labTest.name).join(', ')}</p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Sample Barcode / Specimen ID <span className="text-[#DC5555]">*</span>
                </label>
                <input
                  required
                  type="text"
                  className="mc-input w-full font-mono text-xs"
                  value={sampleIdentifier}
                  onChange={(e) => setSampleIdentifier(e.target.value)}
                  placeholder="e.g. SMP-261128-4019"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">Specimen Type</label>
                  <select
                    className="mc-select w-full text-xs"
                    value={specimenType}
                    onChange={(e) => setSpecimenType(e.target.value)}
                  >
                    <option value="Venous Blood">Venous Blood (EDTA/Serum)</option>
                    <option value="Urine (Midstream)">Urine (Midstream)</option>
                    <option value="Nasopharyngeal Swab">Nasopharyngeal Swab</option>
                    <option value="Sputum">Sputum</option>
                    <option value="Stool Specimen">Stool Specimen</option>
                    <option value="Biopsy / Tissue">Biopsy / Tissue</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">Container / Vial ID</label>
                  <input
                    type="text"
                    className="mc-input w-full text-xs"
                    value={containerId}
                    onChange={(e) => setContainerId(e.target.value)}
                    placeholder="e.g. TUBE-104"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F1F6FC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !sampleIdentifier.trim()}
                  className="mc-btn-primary rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Registering…' : 'Confirm Sample Received'}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}
      </div>
    </AppShell>
  );
}
