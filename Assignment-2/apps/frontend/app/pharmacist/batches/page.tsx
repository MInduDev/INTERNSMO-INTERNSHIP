'use client';

import React, { useEffect, useState } from 'react';
import { PackageCheck, Plus, AlertOctagon, SlidersHorizontal } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, formatDate } from '@/lib/format';
import type { MedicineBatchItem, MedicineItem } from '@/lib/types';

export default function PharmacistBatchesPage() {
  const { showToast } = useAuth();
  const [batches, setBatches] = useState<MedicineBatchItem[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedBatchForAdjust, setSelectedBatchForAdjust] = useState<MedicineBatchItem | null>(null);
  const [adjustQty, setAdjustQty] = useState('10');
  const [adjustReason, setAdjustReason] = useState('Physical audit recount');
  const [adjusting, setAdjusting] = useState(false);

  const [form, setForm] = useState({
    medicineId: '',
    batchNumber: '',
    quantity: '100',
    unitCost: '12.50',
    mrp: '25.00',
    manufacturedOn: new Date().toISOString().slice(0, 10),
    expiresOn: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
  });
  const pageSize = 15;

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      const [batchRes, medRes] = await Promise.allSettled([
        apiRequest<{ items: MedicineBatchItem[]; total: number }>(`/pharmacy/batches?${params}`),
        apiRequest<MedicineItem[]>('/pharmacy/medicines'),
      ]);
      if (batchRes.status === 'fulfilled') {
        setBatches(batchRes.value.items ?? []);
        setTotal(batchRes.value.total ?? 0);
      }
      if (medRes.status === 'fulfilled') {
        const list = Array.isArray(medRes.value) ? medRes.value : [];
        setMedicines(list);
        if (list.length > 0 && !form.medicineId) {
          setForm((f) => ({ ...f, medicineId: list[0].id }));
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load stock batches.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(1);
  }, []);

  async function handleReceiveBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!form.medicineId) {
      showToast('Select a medicine for the stock lot.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/pharmacy/batches/receive', {
        method: 'POST',
        body: {
          medicineId: form.medicineId,
          batchNumber: form.batchNumber.trim().toUpperCase(),
          quantityOnHand: parseInt(form.quantity, 10),
          unitCost: parseFloat(form.unitCost) || 0,
          mrp: parseFloat(form.mrp) || 0,
          manufacturedOn: new Date(form.manufacturedOn).toISOString(),
          expiresOn: new Date(form.expiresOn).toISOString(),
        },
      });
      showToast('Medicine batch received into inventory.');
      setShowModal(false);
      setForm((f) => ({
        ...f,
        batchNumber: '',
        quantity: '100',
      }));
      void loadData(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to receive batch.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustStock(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBatchForAdjust) return;
    setAdjusting(true);
    try {
      await apiRequest(`/pharmacy/batches/${selectedBatchForAdjust.id}/adjust`, {
        method: 'POST',
        body: {
          adjustedQuantity: parseInt(adjustQty, 10),
          reason: adjustReason.trim(),
        },
      });
      showToast('Stock batch adjusted successfully.');
      setSelectedBatchForAdjust(null);
      void loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Stock adjustment failed.', 'error');
    } finally {
      setAdjusting(false);
    }
  }

  const columns: TableColumn<MedicineBatchItem>[] = [
    {
      key: 'batch',
      header: 'Batch Number',
      render: (b) => <span className="font-mono font-semibold text-[#1266B1]">{b.batchNumber}</span>,
    },
    {
      key: 'medicine',
      header: 'Medicine',
      render: (b) => <span className="font-medium text-[#172B45]">{b.medicine?.name ?? '—'}</span>,
    },
    {
      key: 'qty',
      header: 'Stock on Hand',
      render: (b) => <span className="font-semibold text-[#172B45]">{b.quantityOnHand}</span>,
    },
    {
      key: 'expiry',
      header: 'Expiry Date',
      render: (b) => {
        const isExpiringSoon = new Date(b.expiresOn).getTime() - Date.now() < 30 * 86400000;
        return (
          <span className={`text-xs ${isExpiringSoon ? 'font-bold text-[#DC5555]' : 'text-[#172B45]'}`}>
            {formatDate(b.expiresOn)}
          </span>
        );
      },
    },
    {
      key: 'mrp',
      header: 'MRP',
      align: 'right',
      render: (b) => <span className="text-xs font-semibold">{formatCurrency(b.mrp, 'INR')}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (b) => (
        <button
          type="button"
          onClick={() => {
            setSelectedBatchForAdjust(b);
            setAdjustQty(String(b.quantityOnHand));
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#1266B1] hover:bg-[#f1f5f9]"
        >
          <SlidersHorizontal className="h-3 w-3" /> Adjust
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['PHARMACIST']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Stock Batches &amp; Expiries</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Physical medicine lots, manufacturing dates, and FIFO tracking</p>
          </div>
          <button
            onClick={() => setShowModal(true)}
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm"
          >
            <Plus className="h-4 w-4" /> Receive Batch
          </button>
        </div>

        {loading && <LoadingState label="Loading stock batches..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Batches in Stock (${total})`}>
            <DataTable
              columns={columns}
              rows={batches}
              rowKey={(b) => b.id}
              emptyTitle="No stock batches recorded"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}

        {/* Modal: Receive Stock Batch (WF-018) */}
        {showModal && (
          <ModalDialog open={showModal} title="Receive Medicine Stock Batch" onClose={() => setShowModal(false)}>
            <form onSubmit={handleReceiveBatch} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Medicine Catalogue Item <span className="text-[#DC5555]">*</span>
                </label>
                <select
                  required
                  className="mc-select w-full text-xs"
                  value={form.medicineId}
                  onChange={(e) => setForm((f) => ({ ...f, medicineId: e.target.value }))}
                >
                  <option value="">Select a medication…</option>
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.strength}) — {m.form}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                    Batch Number <span className="text-[#DC5555]">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    className="mc-input w-full font-mono text-xs uppercase"
                    placeholder="e.g. BATCH-2026-90"
                    value={form.batchNumber}
                    onChange={(e) => setForm((f) => ({ ...f, batchNumber: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                    Quantity on Hand <span className="text-[#DC5555]">*</span>
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    className="mc-input w-full text-xs"
                    value={form.quantity}
                    onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">Unit Cost (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="mc-input w-full text-xs"
                    value={form.unitCost}
                    onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">MRP (₹) <span className="text-[#DC5555]">*</span></label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0"
                    className="mc-input w-full text-xs"
                    value={form.mrp}
                    onChange={(e) => setForm((f) => ({ ...f, mrp: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">Manufacture Date</label>
                  <input
                    type="date"
                    className="mc-input w-full text-xs"
                    value={form.manufacturedOn}
                    onChange={(e) => setForm((f) => ({ ...f, manufacturedOn: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#172B45]">Expiry Date <span className="text-[#DC5555]">*</span></label>
                  <input
                    required
                    type="date"
                    className="mc-input w-full text-xs"
                    value={form.expiresOn}
                    onChange={(e) => setForm((f) => ({ ...f, expiresOn: e.target.value }))}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F1F6FC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="mc-btn-primary rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {saving ? 'Receiving…' : 'Confirm Stock Receipt'}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}

        {/* Modal: Adjust Stock Quantity */}
        {selectedBatchForAdjust && (
          <ModalDialog open={Boolean(selectedBatchForAdjust)} title={`Adjust Stock: Batch ${selectedBatchForAdjust.batchNumber}`} onClose={() => setSelectedBatchForAdjust(null)}>
            <form onSubmit={handleAdjustStock} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  New Stock Count <span className="text-[#DC5555]">*</span>
                </label>
                <input
                  required
                  type="number"
                  min="0"
                  className="mc-input w-full text-xs"
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Adjustment Reason <span className="text-[#DC5555]">*</span>
                </label>
                <input
                  required
                  type="text"
                  className="mc-input w-full text-xs"
                  placeholder="e.g. Physical inventory reconciliation count"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedBatchForAdjust(null)}
                  className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F1F6FC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjusting}
                  className="mc-btn-primary rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {adjusting ? 'Adjusting…' : 'Record Adjustment'}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}
      </div>
    </AppShell>
  );
}
