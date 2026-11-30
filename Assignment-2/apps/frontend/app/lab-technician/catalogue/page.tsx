'use client';

import React, { useEffect, useState } from 'react';
import { Search, Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency } from '@/lib/format';
import type { LabTestCatalogueItem } from '@/lib/types';

export default function LabTechnicianCataloguePage() {
  const { showToast } = useAuth();
  const [catalogue, setCatalogue] = useState<LabTestCatalogueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    testType: 'HEMATOLOGY',
    price: '500',
    analyteName: '',
    lowerBound: '',
    upperBound: '',
    unit: 'mg/dL',
    sexCategory: 'ANY' as 'ANY' | 'MALE' | 'FEMALE',
  });
  const pageSize = 15;

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const all = await apiRequest<LabTestCatalogueItem[]>(`/lab-tests${q}`);
      const list = Array.isArray(all) ? all : [];
      setTotal(list.length);
      const start = (p - 1) * pageSize;
      setCatalogue(list.slice(start, start + pageSize));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load test catalogue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    void loadData(1);
  }, [search]);

  async function handleAddTest(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const referenceRanges = form.analyteName.trim()
        ? [{
            analyteCode: form.code.trim().toUpperCase(),
            analyteName: form.analyteName.trim(),
            sexCategory: form.sexCategory,
            lowerBound: form.lowerBound ? parseFloat(form.lowerBound) : undefined,
            upperBound: form.upperBound ? parseFloat(form.upperBound) : undefined,
            unit: form.unit.trim(),
          }]
        : undefined;

      await apiRequest('/lab-tests', {
        method: 'POST',
        body: {
          code: form.code.trim().toUpperCase(),
          name: form.name.trim(),
          testType: form.testType,
          price: parseFloat(form.price) || 0,
          referenceRanges,
        },
      });
      showToast('Diagnostic test added to catalogue.');
      setShowModal(false);
      setForm({
        code: '',
        name: '',
        testType: 'HEMATOLOGY',
        price: '500',
        analyteName: '',
        lowerBound: '',
        upperBound: '',
        unit: 'mg/dL',
        sexCategory: 'ANY',
      });
      void loadData(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add test.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<LabTestCatalogueItem>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (t) => <span className="font-mono text-xs font-semibold text-[#1266B1]">{t.code}</span>,
    },
    {
      key: 'name',
      header: 'Test Name',
      render: (t) => <span className="font-medium text-[#172B45]">{t.name}</span>,
    },
    {
      key: 'type',
      header: 'Discipline',
      render: (t) => <span className="text-xs text-[#64748B]">{t.testType}</span>,
    },
    {
      key: 'ranges',
      header: 'Reference Interval',
      render: (t) => {
        const rr = t.referenceRanges?.[0];
        if (!rr) return <span className="text-xs text-[#64748B]">Standard</span>;
        return (
          <span className="font-mono text-xs text-[#172B45]">
            {rr.lowerBound ?? 0} – {rr.upperBound ?? '∞'} {rr.unit} ({rr.sexCategory})
          </span>
        );
      },
    },
    {
      key: 'price',
      header: 'Tariff',
      align: 'right',
      render: (t) => <span className="text-xs font-semibold">{formatCurrency(t.price, 'INR')}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <StatusBadge status={t.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ];

  return (
    <AppShell allowedRoles={['LAB_TECHNICIAN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Diagnostic Test Catalogue</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Investigation profiles, reference ranges, and standard pricing</p>
          </div>
          <button
            onClick={() => setShowModal(true)}
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" /> Add Test
          </button>
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search diagnostic tests..."
            className="mc-input w-full pl-9"
          />
        </div>

        {loading && <LoadingState label="Loading catalogue..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Catalogue Entries (${total})`}>
            <DataTable
              columns={columns}
              rows={catalogue}
              rowKey={(t) => t.id}
              emptyTitle="No test entries configured"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title="Add Diagnostic Test" onClose={() => setShowModal(false)}>
        <form onSubmit={handleAddTest} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">
              Test Code <span className="text-[#DC5555]">*</span>
            </label>
            <input
              required
              className="mc-input w-full font-mono"
              placeholder="e.g. CBC-01"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">
              Test Name <span className="text-[#DC5555]">*</span>
            </label>
            <input
              required
              className="mc-input w-full"
              placeholder="e.g. Complete Blood Count (CBC)"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Category / Discipline</label>
              <select
                className="mc-select w-full"
                value={form.testType}
                onChange={(e) => setForm((f) => ({ ...f, testType: e.target.value }))}
              >
                <option value="HEMATOLOGY">Hematology</option>
                <option value="BIOCHEMISTRY">Biochemistry</option>
                <option value="SEROLOGY">Serology</option>
                <option value="MICROBIOLOGY">Microbiology</option>
                <option value="RADIOLOGY">Radiology</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Tariff Fee (₹)</label>
              <input
                type="number"
                min="0"
                className="mc-input w-full"
                value={form.price}
                onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
              />
            </div>
          </div>

          {/* Reference Interval Configuration (LT-01) */}
          <div className="rounded-xl border border-[#E1EAF3] bg-[#fafcff] p-3 text-xs space-y-3">
            <p className="font-semibold text-[#172B45]">Reference Interval / Normal Range (Optional)</p>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Primary Analyte / Parameter</label>
              <input
                type="text"
                className="mc-input w-full text-xs"
                placeholder="e.g. Hemoglobin, Glucose, WBC"
                value={form.analyteName}
                onChange={(e) => setForm((f) => ({ ...f, analyteName: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Lower Bound</label>
                <input
                  type="number"
                  step="0.01"
                  className="mc-input w-full text-xs"
                  placeholder="e.g. 13.5"
                  value={form.lowerBound}
                  onChange={(e) => setForm((f) => ({ ...f, lowerBound: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Upper Bound</label>
                <input
                  type="number"
                  step="0.01"
                  className="mc-input w-full text-xs"
                  placeholder="e.g. 17.5"
                  value={form.upperBound}
                  onChange={(e) => setForm((f) => ({ ...f, upperBound: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Unit</label>
                <input
                  type="text"
                  className="mc-input w-full text-xs"
                  placeholder="g/dL, mg/dL"
                  value={form.unit}
                  onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                />
              </div>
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
              {saving ? 'Saving...' : 'Save Test'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
