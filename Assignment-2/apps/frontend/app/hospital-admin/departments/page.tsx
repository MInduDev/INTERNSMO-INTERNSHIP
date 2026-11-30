'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Search, Pencil, Power } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { DepartmentItem } from '@/lib/types';

interface DeptForm {
  name: string;
  code: string;
  description: string;
  consultationFee: string;
}

export default function HospitalAdminDepartmentsPage() {
  const { user, showToast } = useAuth();
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<DeptForm>({ name: '', code: '', description: '', consultationFee: '' });
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ items: DepartmentItem[]; total: number }>(`/hospitals/me/departments?page=${p}&pageSize=${pageSize}&includeInactive=true&search=${encodeURIComponent(search.trim())}`);
      setDepartments(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load departments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    void load(1);
  }, [search]);

  function handleOpenCreate() {
    setEditingDeptId(null);
    setForm({ name: '', code: '', description: '', consultationFee: '' });
    setShowModal(true);
  }

  async function handleOpenEdit(departmentId: string) {
    try {
      const department = await apiRequest<DepartmentItem>(`/hospitals/me/departments/${departmentId}`);
      setEditingDeptId(department.id);
      setForm({
        name: department.name,
        code: department.code ?? '',
        description: department.description ?? '',
        consultationFee: String(department.consultationFee ?? '0'),
      });
      setShowModal(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load department details.', 'error');
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const feeText = form.consultationFee.trim();
    if (feeText && (!/^\d+(?:\.\d{1,2})?$/.test(feeText) || !Number.isFinite(Number(feeText)) || Number(feeText) < 0)) {
      showToast('Consultation fee must be non-negative with at most two decimal places.', 'error');
      return;
    }
    const consultationFee = feeText ? Number(feeText) : undefined;
    setSaving(true);
    try {
      if (editingDeptId) {
        await apiRequest(`/hospitals/me/departments/${editingDeptId}`, {
          method: 'PATCH',
          body: {
            name: form.name.trim(),
            code: form.code?.trim() || undefined,
            description: form.description?.trim() || undefined,
            ...(consultationFee !== undefined ? { consultationFee } : {}),
          },
        });
        showToast('Department updated successfully.');
      } else {
        await apiRequest('/hospitals/me/departments', {
          method: 'POST',
          body: {
            name: form.name.trim(),
            code: form.code?.trim() || undefined,
            description: form.description?.trim() || undefined,
            ...(consultationFee !== undefined ? { consultationFee } : {}),
          },
        });
        showToast('Department created successfully.');
      }
      setShowModal(false);
      setEditingDeptId(null);
      setForm({ name: '', code: '', description: '', consultationFee: '' });
      void load(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save department.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(department: DepartmentItem) {
    try {
      await apiRequest(`/hospitals/me/departments/${department.id}`, {
        method: 'PATCH',
        body: { isActive: !department.isActive },
      });
      showToast(department.isActive ? 'Department deactivated.' : 'Department reactivated.');
      void load(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update department status.', 'error');
    }
  }

  const columns: TableColumn<DepartmentItem>[] = [
    {
      key: 'name',
      header: 'Department',
      render: (d) => (
        <div className="max-w-[28rem]">
          <div className="font-medium">{d.name}</div>
          <p className="mt-1 line-clamp-2 text-xs font-normal text-[#64748B]" title={d.description ?? undefined}>
            {d.description?.trim() || 'No description provided.'}
          </p>
        </div>
      ),
    },
    { key: 'code', header: 'Code', render: (d) => <span className="font-mono text-xs text-[#64748B]">{d.code ?? '—'}</span> },
    {
      key: 'fee',
      header: 'Consultation Fee Amount',
      align: 'right',
      render: (d) => <span className="text-xs">{Number(d.consultationFee ?? 0).toFixed(2)}</span>,
    },
    { key: 'status', header: 'Status', render: (d) => <StatusBadge status={d.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      key: 'actions',
      header: 'Action',
      render: (d) => (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenEdit(d.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#1266B1] hover:bg-[#eff6ff]"
          >
            <Pencil className="h-3 w-3" /> Edit
          </button>
          <button
            type="button"
            onClick={() => void handleToggleActive(d)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${d.isActive ? 'border-[#F5C8C8] text-[#B42318] hover:bg-[#FFF5F5]' : 'border-[#B7E4D1] text-[#067647] hover:bg-[#F0FDF6]'}`}
          >
            <Power className="h-3 w-3" /> {d.isActive ? 'Deactivate' : 'Reactivate'}
          </button>
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['HOSPITAL_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Departments</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Clinical departments and persisted consultation fee amounts; fee currency remains unset pending owner policy</p>
          </div>
          <button onClick={handleOpenCreate} className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs">
            <Plus className="h-4 w-4" /> Add Department
          </button>
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search departments…" className="mc-input w-full pl-9" />
        </div>

        {loading && <LoadingState label="Loading departments…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Departments (${total})`}>
            <DataTable columns={columns} rows={departments} rowKey={(d) => d.id} emptyTitle="No departments yet" emptyDescription="Add your first department." />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title={editingDeptId ? 'Edit Department' : 'Add Department'} onClose={() => setShowModal(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Name <span className="text-[#DC5555]">*</span></label>
            <input required className="mc-input w-full" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder="Cardiology" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Code</label>
            <input className="mc-input w-full" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} placeholder="CARD" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Consultation Fee Amount</label>
            <input type="number" min="0" step="0.01" className="mc-input w-full" value={form.consultationFee} onChange={(e) => setForm((p) => ({ ...p, consultationFee: e.target.value }))} placeholder="Optional" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Description</label>
            <textarea className="mc-textarea w-full" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="Department description…" />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50">
              {saving ? 'Saving…' : editingDeptId ? 'Update Department' : 'Save Department'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
