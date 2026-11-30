'use client';

import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { DepartmentItem, RoomItem } from '@/lib/types';
import { BedDouble } from 'lucide-react';

export default function HospitalAdminRoomsBedsPage() {
  const { showToast } = useAuth();
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', floorLabel: '', totalBeds: '1', departmentId: '' });
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ items: RoomItem[]; total: number }>(`/hospitals/me/rooms?page=${p}&pageSize=${pageSize}`);
      setRooms(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load rooms.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(1); }, []);

  useEffect(() => {
    void apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500')
      .then((result) => setDepartments(result.items ?? []))
      .catch(() => setDepartments([]));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/hospitals/me/rooms', {
        method: 'POST',
        body: {
          code: form.code.trim(),
          name: form.name?.trim() || undefined,
          floorLabel: form.floorLabel?.trim() || undefined,
          totalBeds: Number(form.totalBeds),
          departmentId: form.departmentId || undefined,
        },
      });
      showToast('Room created successfully.');
      setShowModal(false);
      setForm({ code: '', name: '', floorLabel: '', totalBeds: '1', departmentId: '' });
      setPage(1);
      void load(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to create room.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<RoomItem>[] = [
    { key: 'code', header: 'Room Code', render: (r) => <span className="font-mono font-semibold text-[#1266B1]">{r.code}</span> },
    { key: 'name', header: 'Room Name', render: (r) => <span>{r.name ?? '—'}</span> },
    { key: 'floor', header: 'Floor', render: (r) => <span className="text-xs">{r.floorLabel ?? '—'}</span> },
    { key: 'department', header: 'Department', render: (r) => <span className="text-xs">{r.department?.name ?? 'Unassigned'}</span> },
    { key: 'beds', header: 'Beds', align: 'right', render: (r) => <span>{r._count?.beds ?? 0}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
  ];

  const activeRooms = total;

  return (
    <AppShell allowedRoles={['HOSPITAL_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Rooms &amp; Beds</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Hospital room and bed management</p>
          </div>
          <button onClick={() => setShowModal(true)} className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs">
            <Plus className="h-4 w-4" /> Add Room
          </button>
        </div>

        {!loading && !error && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Total Rooms" value={total} icon={<BedDouble className="h-5 w-5" />} tone="blue" />
            <StatCard label="Active Rooms" value={activeRooms} icon={<BedDouble className="h-5 w-5" />} tone="green" />
            <StatCard label="Inactive" value={total - activeRooms} icon={<BedDouble className="h-5 w-5" />} tone="amber" />
          </div>
        )}

        {loading && <LoadingState label="Loading rooms…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Rooms (${total})`}>
            <DataTable columns={columns} rows={rooms} rowKey={(r) => r.id} emptyTitle="No rooms yet" emptyDescription="Add your first room to manage beds." />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title="Add Room" onClose={() => setShowModal(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Room Code <span className="text-[#DC5555]">*</span></label>
            <input required className="mc-input w-full font-mono" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} placeholder="R-101" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Room Name</label>
            <input className="mc-input w-full" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder="General Ward A" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Floor / Ward</label>
            <input className="mc-input w-full" value={form.floorLabel} onChange={(e) => setForm((p) => ({ ...p, floorLabel: e.target.value }))} placeholder="Floor 2 – ICU" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Department</label>
            <select className="mc-input w-full" value={form.departmentId} onChange={(e) => setForm((p) => ({ ...p, departmentId: e.target.value }))}>
              <option value="">Unassigned</option>
              {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64748B]">Total Beds</label>
            <input type="number" min="1" className="mc-input w-full" value={form.totalBeds} onChange={(e) => setForm((p) => ({ ...p, totalBeds: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50">
              {saving ? 'Creating…' : 'Create Room'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
