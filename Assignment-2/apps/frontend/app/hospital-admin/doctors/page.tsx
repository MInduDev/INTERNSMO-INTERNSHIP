'use client';

import React, { useEffect, useState } from 'react';
import { Ban, CheckCircle2, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName, getInitials } from '@/lib/format';
import type { DepartmentItem, DoctorDirectoryItem } from '@/lib/types';

interface DoctorInviteLink {
  email: string;
  url: string;
  expiresIn: number;
  emailQueued: boolean;
}

export default function HospitalAdminDoctorsPage() {
  const { user, showToast } = useAuth();
  const [doctors, setDoctors] = useState<DoctorDirectoryItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [inviteLink, setInviteLink] = useState<DoctorInviteLink | null>(null);
  const [editingDoctor, setEditingDoctor] = useState<DoctorDirectoryItem | null>(null);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '', specialization: '', licenseNumber: '', departmentId: '' });
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    specialization: 'General Medicine',
    licenseNumber: '',
    departmentId: '',
  });
  const pageSize = 12;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const all = await apiRequest<DoctorDirectoryItem[]>('/hospitals/me/doctors');
      const list = Array.isArray(all) ? all : [];
      setTotal(list.length);
      const start = (p - 1) * pageSize;
      setDoctors(list.slice(start, start + pageSize));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load doctors.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(1);
    void apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500')
      .then((result) => setDepartments(result.items ?? []))
      .catch(() => setDepartments([]));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.hospitalId) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ invitationToken: string; invitationExpiresIn: number; invitationEmailQueued: boolean }>(`/hospitals/${user.hospitalId}/staff`, {
        method: 'POST',
        body: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          role: 'DOCTOR',
          specialization: form.specialization.trim(),
          licenseNumber: form.licenseNumber.trim() || undefined,
          departmentId: form.departmentId || undefined,
        },
      });
      const url = `${window.location.origin}/accept-invitation?token=${encodeURIComponent(result.invitationToken)}`;
      setInviteLink({ email: form.email.trim(), url, expiresIn: result.invitationExpiresIn, emailQueued: result.invitationEmailQueued });
      showToast(result.invitationEmailQueued ? `Doctor setup email queued for ${form.email}.` : 'Email could not be queued; copy the doctor setup link below and share it manually.', result.invitationEmailQueued ? 'success' : 'error');
      setShowModal(false);
      setForm({
        firstName: '',
        lastName: '',
        email: '',
        specialization: 'General Medicine',
        licenseNumber: '',
        departmentId: '',
      });
      void load(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to create doctor.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function saveDoctorEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingDoctor) return;
    setSaving(true);
    try {
      await apiRequest(`/hospitals/me/doctors/${editingDoctor.id}`, { method: 'PATCH', body: { ...editForm, licenseNumber: editForm.licenseNumber || null, departmentId: editForm.departmentId || null } });
      showToast('Doctor profile updated.');
      setEditingDoctor(null);
      await load(page);
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not update doctor profile.', 'error'); }
    finally { setSaving(false); }
  }

  async function changeDoctorStatus(doctor: DoctorDirectoryItem) {
    const isActive = !doctor.isActive;
    try {
      await apiRequest(`/hospitals/me/doctors/${doctor.id}/status`, { method: 'PATCH', body: { isActive } });
      showToast(isActive ? 'Doctor account reactivated.' : 'Doctor account deactivated.');
      await load(page);
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not update doctor access.', 'error'); }
  }

  async function deleteDoctor(doctor: DoctorDirectoryItem) {
    const name = fullName(doctor.user);
    if (!window.confirm(`Delete Dr. ${name}? Their account will be disabled and appointments/medical records will be retained.`)) return;
    try {
      await apiRequest(`/hospitals/me/doctors/${doctor.id}`, { method: 'DELETE' });
      showToast('Doctor deleted. Historical records were retained.');
      await load(page);
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not delete doctor.', 'error'); }
  }

  const columns: TableColumn<DoctorDirectoryItem>[] = [
    {
      key: 'name',
      header: 'Doctor',
      render: (d) => (
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-xs font-bold text-white">
            {getInitials(d.user.firstName, d.user.lastName)}
          </span>
          <div>
            <p className="font-medium text-[#172B45]">Dr. {fullName(d.user)}</p>
            <p className="text-[11px] text-[#64748B]">{d.specialization}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'dept',
      header: 'Department',
      render: (d) => (
        <span className="text-xs">
          {d.doctorDepartments?.map((dd) => dd.department.name).join(', ') || '—'}
        </span>
      ),
    },
    { key: 'license', header: 'License No.', render: (d) => <span className="font-mono text-xs text-[#64748B]">{d.licenseNumber ?? '—'}</span> },
    { key: 'status', header: 'Status', render: (d) => <StatusBadge status={d.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
    { key: 'actions', header: 'Actions', render: (d) => <div className="flex items-center gap-2">
      <button type="button" className="mc-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs" onClick={() => { setEditingDoctor(d); setEditForm({ firstName: d.user.firstName, lastName: d.user.lastName, phone: d.user.phone ?? '', specialization: d.specialization, licenseNumber: d.licenseNumber ?? '', departmentId: d.doctorDepartments[0]?.department.id ?? '' }); }}><Pencil className="h-3.5 w-3.5" /> Edit</button>
      <button type="button" title={d.isActive ? 'Deactivate' : 'Reactivate'} className="mc-btn-secondary p-1.5" onClick={() => void changeDoctorStatus(d)}>{d.isActive ? <Ban className="h-3.5 w-3.5 text-amber-600" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}</button>
      <button type="button" title="Delete" className="mc-btn-secondary p-1.5" onClick={() => void deleteDoctor(d)}><Trash2 className="h-3.5 w-3.5 text-red-600" /></button>
    </div> },
  ];

  return (
    <AppShell allowedRoles={['HOSPITAL_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Doctor Profiles</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Invite a doctor and set up their clinical profile. Doctors also appear in the Staff Directory.</p>
          </div>
          <button onClick={() => setShowModal(true)} className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs">
            <Plus className="h-4 w-4" /> Add Doctor
          </button>
        </div>

        {inviteLink && (
          <div role="status" className="rounded-xl border border-[#B7E4CA] bg-[#E7F6EF] p-4 text-sm">
            <p className="font-semibold text-[#16794A]">{inviteLink.emailQueued ? `Setup email queued for ${inviteLink.email}.` : `Email could not be queued for ${inviteLink.email}; share this setup link manually.`}</p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input readOnly value={inviteLink.url} className="mc-input min-w-0 flex-1 bg-white text-xs" aria-label="Doctor setup link" />
              <button type="button" onClick={() => void navigator.clipboard.writeText(inviteLink.url).then(() => showToast('Setup link copied.')).catch(() => showToast('Could not copy link. Copy it manually.', 'error'))} className="mc-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-xs">
                <Copy className="h-4 w-4" /> Copy setup link
              </button>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">The doctor sets their own password. This link expires in {Math.floor(inviteLink.expiresIn / 3600)} hours and can be used once.</p>
          </div>
        )}

        {loading && <LoadingState label="Loading doctors…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Doctors (${total})`}>
            <DataTable columns={columns} rows={doctors} rowKey={(d) => d.id} emptyTitle="No doctors yet" emptyDescription="Set up doctor profiles to enable appointment booking." />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={showModal} title="Invite Doctor & Create Profile" onClose={() => setShowModal(false)}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#172B45]">First Name <span className="text-[#DC5555]">*</span></label>
              <input required className="mc-input w-full text-xs" value={form.firstName} onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))} placeholder="Ananya" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#172B45]">Last Name <span className="text-[#DC5555]">*</span></label>
              <input required className="mc-input w-full text-xs" value={form.lastName} onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))} placeholder="Sharma" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#172B45]">Email <span className="text-[#DC5555]">*</span></label>
            <input required type="email" className="mc-input w-full text-xs" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} placeholder="dr.sharma@hospital.com" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#172B45]">Specialization <span className="text-[#DC5555]">*</span></label>
              <input required className="mc-input w-full text-xs" value={form.specialization} onChange={(e) => setForm((p) => ({ ...p, specialization: e.target.value }))} placeholder="Cardiology" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#172B45]">License Number</label>
              <input className="mc-input w-full text-xs" value={form.licenseNumber} onChange={(e) => setForm((p) => ({ ...p, licenseNumber: e.target.value }))} placeholder="MCI-12345" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#172B45]">Department</label>
            <select className="mc-input w-full text-xs" value={form.departmentId} onChange={(e) => setForm((p) => ({ ...p, departmentId: e.target.value }))}>
              <option value="">No department assigned</option>
              {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </select>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50">
              {saving ? 'Sending invite…' : 'Create Profile & Send Invite'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={!!editingDoctor} title="Edit Doctor Profile" onClose={() => setEditingDoctor(null)}>
        <form onSubmit={saveDoctorEdit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="mb-1 block text-xs font-semibold">First Name</label><input required className="mc-input w-full text-xs" value={editForm.firstName} onChange={(e) => setEditForm((p) => ({ ...p, firstName: e.target.value }))} /></div>
            <div><label className="mb-1 block text-xs font-semibold">Last Name</label><input required className="mc-input w-full text-xs" value={editForm.lastName} onChange={(e) => setEditForm((p) => ({ ...p, lastName: e.target.value }))} /></div>
          </div>
          <div><label className="mb-1 block text-xs font-semibold">Phone</label><input type="tel" className="mc-input w-full text-xs" value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} /></div>
          <div><label className="mb-1 block text-xs font-semibold">Specialization</label><input required className="mc-input w-full text-xs" value={editForm.specialization} onChange={(e) => setEditForm((p) => ({ ...p, specialization: e.target.value }))} /></div>
          <div><label className="mb-1 block text-xs font-semibold">License Number</label><input className="mc-input w-full text-xs" value={editForm.licenseNumber} onChange={(e) => setEditForm((p) => ({ ...p, licenseNumber: e.target.value }))} /></div>
          <div><label className="mb-1 block text-xs font-semibold">Department</label><select className="mc-select w-full text-xs" value={editForm.departmentId} onChange={(e) => setEditForm((p) => ({ ...p, departmentId: e.target.value }))}><option value="">No department assigned</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></div>
          <p className="text-xs text-[#64748B]">Email is read-only. Deleting or deactivating the account preserves its historical records.</p>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingDoctor(null)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs">Cancel</button><button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-xs">{saving ? 'Saving…' : 'Save Changes'}</button></div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
