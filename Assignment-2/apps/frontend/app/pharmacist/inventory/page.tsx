'use client';

import React, { useEffect, useState } from 'react';
import { Search, Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { MedicineItem, MedicineForm } from '@/lib/types';

export default function PharmacistInventoryPage() {
  const { user, showToast } = useAuth();
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    strength: '',
    form: 'TABLET' as MedicineForm,
    stockUnit: 'STRIP',
    reorderLevel: '10',
  });
  const pageSize = 15;

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<{ items: MedicineItem[]; total: number }>(
        `/pharmacy/medicines?${params}`
      );
      setMedicines(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    void loadData(1);
  }, [search]);

  async function handleCreateMedicine(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/pharmacy/medicines', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          strength: form.strength?.trim() || undefined,
          form: form.form,
          stockUnit: form.stockUnit.trim() || 'STRIP',
          reorderLevel: parseInt(form.reorderLevel) || 10,
        },
      });
      showToast('Medicine created successfully.');
      setShowModal(false);
      setForm({ name: '', strength: '', form: 'TABLET', stockUnit: 'STRIP', reorderLevel: '10' });
      void loadData(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to create medicine.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<MedicineItem>[] = [
    {
      key: 'name',
      header: 'Medicine',
      render: (m) => <span className="font-medium text-[#172B45]">{m.name}</span>,
    },
    {
      key: 'strength',
      header: 'Strength',
      render: (m) => <span className="text-xs">{m.strength ?? '—'}</span>,
    },
    {
      key: 'form',
      header: 'Formulation',
      render: (m) => <span className="text-xs text-[#64748B]">{m.form}</span>,
    },
    {
      key: 'unit',
      header: 'Stock Unit',
      render: (m) => <span className="text-xs">{m.stockUnit}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusBadge status={m.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ];

  return (
    <AppShell allowedRoles={['PHARMACIST']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Pharmacy Inventory</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Formulations, generic mappings and dispensary stock</p>
          </div>
          <button
            onClick={() => setShowModal(true)}
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" /> Add Formulation
          </button>
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search medicine by name..."
            className="mc-input w-full pl-9"
          />
        </div>

        {loading && <LoadingState label="Loading medicine inventory..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Medicines (${total})`}>
            <DataTable
              columns={columns}
              rows={medicines}
              rowKey={(m) => m.id}
              emptyTitle="No medicine items found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title="Add Medicine Formulation" onClose={() => setShowModal(false)}>
        <form onSubmit={handleCreateMedicine} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">
              Medicine Name <span className="text-[#DC5555]">*</span>
            </label>
            <input
              required
              className="mc-input w-full"
              placeholder="e.g. Paracetamol"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Strength</label>
              <input
                className="mc-input w-full"
                placeholder="e.g. 500mg"
                value={form.strength}
                onChange={(e) => setForm((f) => ({ ...f, strength: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Formulation Type</label>
              <select
                className="mc-select w-full"
                value={form.form}
                onChange={(e) => setForm((f) => ({ ...f, form: e.target.value as MedicineForm }))}
              >
                <option value="TABLET">Tablet</option>
                <option value="CAPSULE">Capsule</option>
                <option value="SYRUP">Syrup</option>
                <option value="INJECTION">Injection</option>
                <option value="TOPICAL">Topical</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Stock Dispense Unit</label>
              <input
                className="mc-input w-full"
                placeholder="e.g. STRIP / BOTTLE"
                value={form.stockUnit}
                onChange={(e) => setForm((f) => ({ ...f, stockUnit: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Reorder Level</label>
              <input
                type="number"
                className="mc-input w-full"
                value={form.reorderLevel}
                onChange={(e) => setForm((f) => ({ ...f, reorderLevel: e.target.value }))}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Formulation'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
