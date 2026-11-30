'use client';

import React, { useEffect, useState } from 'react';
import { Ban, CheckCircle2, Copy, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName, getInitials } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/roles';
import type { StaffDirectoryItem } from '@/lib/types';

interface StaffInviteLink {
  email: string;
  url: string;
  expiresIn: number;
  emailQueued: boolean;
}

export default function HospitalAdminStaffPage() {
  const { user, showToast } = useAuth();
  const [staff, setStaff] = useState<StaffDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [inviteLink, setInviteLink] = useState<StaffInviteLink | null>(null);
  const [editingStaff, setEditingStaff] = useState<StaffDirectoryItem | null>(null);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '' });
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '', role: 'NURSE' });
  const pageSize = 15;
  const [nurses, setNurses] = useState<Array<{ id: string; firstName: string; lastName: string }>>([]);
  const [assignments, setAssignments] = useState<Array<{ id: string; nurseUserId: string; patientId: string; endedAt: string | null; nurse: { firstName: string; lastName: string }; patient: { id: string; user: { firstName: string; lastName: string } } }>>([]);
  const [assignmentForm, setAssignmentForm] = useState({ nurseUserId: '', patientId: '', reason: '' });

  useEffect(() => {
    Promise.all([
      apiRequest<Array<{ id: string; firstName: string; lastName: string }>>('/hospitals/me/nurses'),
      apiRequest<typeof assignments>('/hospitals/me/nurse-patient-assignments'),
    ]).then(([nurseList, assignmentList]) => { setNurses(nurseList); setAssignments(assignmentList); }).catch(() => {});
  }, []);

  async function createAssignment(event: React.FormEvent) {
    event.preventDefault();
    try {
      await apiRequest('/hospitals/me/nurse-patient-assignments', { method: 'POST', body: { nurseUserId: assignmentForm.nurseUserId, patientId: assignmentForm.patientId, reason: assignmentForm.reason || undefined } });
      showToast('Nurse assignment created.');
      setAssignmentForm({ nurseUserId: '', patientId: '', reason: '' });
      const list = await apiRequest<typeof assignments>('/hospitals/me/nurse-patient-assignments');
      setAssignments(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create assignment.', 'error');
    }
  }

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const allStaff = await apiRequest<StaffDirectoryItem[]>('/hospitals/me/staff');
      const list = Array.isArray(allStaff) ? allStaff : [];
      const query = search.trim().toLowerCase();
      const filtered = query
        ? list.filter(
            (s) =>
              s.firstName?.toLowerCase().includes(query) ||
              s.lastName?.toLowerCase().includes(query) ||
              s.email?.toLowerCase().includes(query) ||
              s.role?.toLowerCase().includes(query)
          )
        : list;
      setTotal(filtered.length);
      const start = (p - 1) * pageSize;
      setStaff(filtered.slice(start, start + pageSize));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load staff directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { setPage(1); void load(1); }, [search]);

  async function handleInvite(e: React.FormEvent) {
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
          role: form.role,
        },
      });
      const url = `${window.location.origin}/accept-invitation?token=${encodeURIComponent(result.invitationToken)}`;
      setInviteLink({ email: form.email.trim(), url, expiresIn: result.invitationExpiresIn, emailQueued: result.invitationEmailQueued });
      showToast(result.invitationEmailQueued ? `Setup email queued for ${form.email}.` : 'Setup email could not be queued; copy the link below and share it manually.', result.invitationEmailQueued ? 'success' : 'error');
      setShowModal(false);
      setForm({ firstName: '', lastName: '', email: '', phone: '', role: 'NURSE' });
      void load(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to invite staff member.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function saveStaffEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingStaff) return;
    setSaving(true);
    try {
      await apiRequest(`/hospitals/me/staff/${editingStaff.id}`, { method: 'PATCH', body: editForm });
      showToast('Staff details updated.');
      setEditingStaff(null);
      await load(page);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update staff details.', 'error');
    } finally { setSaving(false); }
  }

  async function changeStaffStatus(member: StaffDirectoryItem) {
    const isActive = !member.isActive;
    try {
      await apiRequest(`/hospitals/me/staff/${member.id}/status`, { method: 'PATCH', body: { isActive } });
      showToast(isActive ? 'Staff account reactivated.' : 'Staff account deactivated.');
      await load(page);
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not update staff access.', 'error'); }
  }

  async function deleteStaff(member: StaffDirectoryItem) {
    if (!window.confirm(`Delete ${fullName(member)}? Their account will be disabled and its records retained for history.`)) return;
    try {
      await apiRequest(`/hospitals/me/staff/${member.id}`, { method: 'DELETE' });
      showToast('Staff member deleted. Historical records were retained.');
      await load(page);
    } catch (err) { showToast(err instanceof Error ? err.message : 'Could not delete staff member.', 'error'); }
  }

  const STAFF_ROLES = ['NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN', 'PHARMACIST', 'ACCOUNTANT'];

  const columns: TableColumn<StaffDirectoryItem>[] = [
    {
      key: 'name',
      header: 'Staff Member',
      render: (s) => (
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAF3FC] text-xs font-bold text-[#1266B1]">
            {getInitials(s.firstName, s.lastName)}
          </span>
          <div>
            <p className="font-medium text-[#172B45]">{fullName(s)}</p>
            <p className="text-[11px] text-[#64748B]">{s.email}</p>
          </div>
        </div>
      ),
    },
    { key: 'role', header: 'Role', render: (s) => <span className="text-xs">{ROLE_LABELS[s.role]}</span> },
    {
      key: 'verified',
      header: 'Email Verified',
      render: (s) => <StatusBadge status={s.emailVerifiedAt ? 'VERIFIED' : 'PENDING'} label={s.emailVerifiedAt ? 'Verified' : 'Pending'} />,
    },
    { key: 'status', header: 'Status', render: (s) => <StatusBadge status={s.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
    { key: 'actions', header: 'Actions', render: (s) => <div className="flex items-center gap-2">
      <button type="button" className="mc-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs" onClick={() => { setEditingStaff(s); setEditForm({ firstName: s.firstName, lastName: s.lastName, phone: s.phone ?? '' }); }}><Pencil className="h-3.5 w-3.5" /> Edit</button>
      <button type="button" title={s.isActive ? 'Deactivate' : 'Reactivate'} className="mc-btn-secondary p-1.5" onClick={() => void changeStaffStatus(s)}>{s.isActive ? <Ban className="h-3.5 w-3.5 text-amber-600" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}</button>
      <button type="button" title="Delete" className="mc-btn-secondary p-1.5" onClick={() => void deleteStaff(s)}><Trash2 className="h-3.5 w-3.5 text-red-600" /></button>
    </div> },
  ];

  return (
    <AppShell allowedRoles={['HOSPITAL_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Staff Directory</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Invite non-doctor staff here. Doctors can be invited with their clinical profile from the Doctors section.</p>
          </div>
          <button onClick={() => setShowModal(true)} className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs">
            <Plus className="h-4 w-4" /> Add Staff
          </button>
        </div>

        {inviteLink && (
          <div role="status" className="rounded-xl border border-[#B7E4CA] bg-[#E7F6EF] p-4 text-sm">
            <p className="font-semibold text-[#16794A]">{inviteLink.emailQueued ? `Setup email queued for ${inviteLink.email}.` : `Email could not be queued for ${inviteLink.email}; share this setup link manually.`}</p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input readOnly value={inviteLink.url} className="mc-input min-w-0 flex-1 bg-white text-xs" aria-label="Staff setup link" />
              <button type="button" onClick={() => void navigator.clipboard.writeText(inviteLink.url).then(() => showToast('Setup link copied.')).catch(() => showToast('Could not copy link. Copy it manually.', 'error'))} className="mc-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-xs">
                <Copy className="h-4 w-4" /> Copy setup link
              </button>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">The staff member sets their own password. This link expires in {Math.floor(inviteLink.expiresIn / 3600)} hours and can be used once.</p>
          </div>
        )}

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search staff…" className="mc-input w-full pl-9" />
        </div>

        {loading && <LoadingState label="Loading staff directory…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Staff (${total})`}>
            <DataTable columns={columns} rows={staff} rowKey={(s) => s.id} emptyTitle="No staff members yet" emptyDescription="Invite your first team member." />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}

        <DashboardCard title="Nurse–Patient Assignments" subtitle="Create and review active assignment history">
          <form onSubmit={createAssignment} className="mb-4 grid gap-3 md:grid-cols-4">
            <select required className="mc-select" value={assignmentForm.nurseUserId} onChange={(e) => setAssignmentForm((p) => ({ ...p, nurseUserId: e.target.value }))}>
              <option value="">Select Nurse</option>
              {nurses.map((nurse) => <option key={nurse.id} value={nurse.id}>{nurse.firstName} {nurse.lastName}</option>)}
            </select>
            <input required className="mc-input" placeholder="Patient UUID" value={assignmentForm.patientId} onChange={(e) => setAssignmentForm((p) => ({ ...p, patientId: e.target.value }))} />
            <input className="mc-input" placeholder="Reason (optional)" value={assignmentForm.reason} onChange={(e) => setAssignmentForm((p) => ({ ...p, reason: e.target.value }))} />
            <button type="submit" className="mc-btn-primary rounded-xl px-4 py-2 text-xs">Create Assignment</button>
          </form>
          {assignments.length === 0 ? <p className="text-xs text-[#64748B]">No assignments yet.</p> : (
            <div className="space-y-2">
              {assignments.map((assignment) => (
                <div key={assignment.id} className="flex items-center justify-between rounded-xl border border-[#e6edf7] px-3 py-2 text-xs">
                  <span>{assignment.nurse.firstName} {assignment.nurse.lastName} → {assignment.patient.user.firstName} {assignment.patient.user.lastName}</span>
                  {!assignment.endedAt ? (
                    <div className="flex items-center gap-2">
                      <select aria-label="Reassign nurse" className="mc-select text-xs" defaultValue="" onChange={async (event) => {
                        if (!event.target.value) return;
                        try {
                          await apiRequest(`/hospitals/me/nurse-patient-assignments/${assignment.id}/reassign`, { method: 'POST', body: { nurseUserId: event.target.value } });
                          showToast('Nurse reassigned.');
                          setAssignments(await apiRequest<typeof assignments>('/hospitals/me/nurse-patient-assignments'));
                        } catch (err) { showToast(err instanceof Error ? err.message : 'Failed to reassign.', 'error'); }
                      }}>
                        <option value="">Reassign</option>
                        {nurses.map((nurse) => <option key={nurse.id} value={nurse.id}>{nurse.firstName} {nurse.lastName}</option>)}
                      </select>
                      <button type="button" className="text-[#E9A23B]" onClick={async () => {
                        try {
                          await apiRequest(`/hospitals/me/nurse-patient-assignments/${assignment.id}/end`, { method: 'POST', body: {} });
                          showToast('Assignment ended.');
                          setAssignments(await apiRequest<typeof assignments>('/hospitals/me/nurse-patient-assignments'));
                        } catch (err) { showToast(err instanceof Error ? err.message : 'Failed to end assignment.', 'error'); }
                      }}>End</button>
                    </div>
                  ) : <StatusBadge status="ENDED" />}
                </div>
              ))}
            </div>
          )}
        </DashboardCard>
      </div>

      <ModalDialog open={showModal} title="Invite Staff Member" onClose={() => setShowModal(false)}>
        <form onSubmit={handleInvite} className="space-y-4">
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">First Name <span className="text-[#DC5555]">*</span></label>
              <input required className="mc-input w-full" value={form.firstName} onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Last Name <span className="text-[#DC5555]">*</span></label>
              <input required className="mc-input w-full" value={form.lastName} onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Email <span className="text-[#DC5555]">*</span></label>
            <input required type="email" className="mc-input w-full" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Phone</label>
            <input type="tel" className="mc-input w-full" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Role <span className="text-[#DC5555]">*</span></label>
            <select className="mc-select w-full" value={form.role} onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}>
              {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r as keyof typeof ROLE_LABELS]}</option>)}
            </select>
            <p className="mt-1.5 text-xs text-[#64748B]">Need to add a doctor? Use the Doctors section to save specialization, license, and department details too.</p>
          </div>
          <div className="flex justify-end gap-2.5 pt-3">
            <button type="button" onClick={() => setShowModal(false)} className="mc-btn-secondary rounded-xl px-4 py-2.5 text-sm font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-50">
              {saving ? 'Sending…' : 'Create and Send Invite'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={!!editingStaff} title="Edit Staff Member" onClose={() => setEditingStaff(null)}>
        <form onSubmit={saveStaffEdit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3.5">
            <div><label className="mb-1.5 block text-sm font-semibold text-[#172B45]">First Name</label><input required className="mc-input w-full" value={editForm.firstName} onChange={(e) => setEditForm((p) => ({ ...p, firstName: e.target.value }))} /></div>
            <div><label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Last Name</label><input required className="mc-input w-full" value={editForm.lastName} onChange={(e) => setEditForm((p) => ({ ...p, lastName: e.target.value }))} /></div>
          </div>
          <div><label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Phone</label><input type="tel" className="mc-input w-full" value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} /></div>
          <p className="text-xs text-[#64748B]">Email and role cannot be changed here. To change either, provision the correct account and deactivate this one.</p>
          <div className="flex justify-end gap-2.5"><button type="button" onClick={() => setEditingStaff(null)} className="mc-btn-secondary rounded-xl px-4 py-2 text-sm">Cancel</button><button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-sm">{saving ? 'Saving…' : 'Save Changes'}</button></div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
