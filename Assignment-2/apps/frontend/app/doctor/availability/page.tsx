'use client';

import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { DepartmentItem, DoctorAvailabilityItem, DoctorDirectoryItem } from '@/lib/types';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function DoctorAvailabilityPage() {
  const { user, showToast } = useAuth();
  const [availability, setAvailability] = useState<DoctorAvailabilityItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Form state for new availability slot
  const [form, setForm] = useState({
    weekday: 1,
    startLocalTime: '09:00',
    endLocalTime: '17:00',
    slotMinutes: 30,
    departmentId: '',
  });

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError('');
      try {
        const [avRes, departmentRes, doctorRes] = await Promise.all([
          apiRequest<DoctorAvailabilityItem[]>('/doctor/availability/mine'),
          apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500'),
          apiRequest<DoctorDirectoryItem[]>('/hospitals/me/doctors'),
        ]);
        setAvailability(Array.isArray(avRes) ? avRes : []);
        const doctor = Array.isArray(doctorRes) ? doctorRes.find((item) => item.user.id === user?.id) : undefined;
        const assignedDepartmentIds = new Set(doctor?.doctorDepartments.map((membership) => membership.department.id) ?? []);
        const activeDepartments = (departmentRes.items ?? []).filter((department) => department.isActive && assignedDepartmentIds.has(department.id));
        setDepartments(activeDepartments);
        setForm((current) => ({ ...current, departmentId: current.departmentId || activeDepartments[0]?.id || '' }));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load availability.');
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/doctor/availability', {
        method: 'POST',
        body: {
          departmentId: form.departmentId,
          weekday: form.weekday,
          startLocalTime: `${form.startLocalTime}:00`,
          endLocalTime: `${form.endLocalTime}:00`,
          slotMinutes: form.slotMinutes,
          effectiveFrom: new Date().toISOString().split('T')[0],
        },
      });
      showToast('Availability updated.');
      const avRes = await apiRequest<DoctorAvailabilityItem[]>('/doctor/availability/mine');
      setAvailability(Array.isArray(avRes) ? avRes : []);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update availability.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Availability Calendar</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Set your weekly availability and consultation slots</p>
        </div>

        {loading && <LoadingState label="Loading availability…" />}
        {!loading && error && (
          <ErrorState message={error} onRetry={() => window.location.reload()} />
        )}

        {!loading && !error && (
          <>
            {/* Current schedule */}
            <DashboardCard title="Current Weekly Schedule">
              {availability.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#64748B]">No availability slots configured yet.</p>
              ) : (
                <div className="space-y-2">
                  {availability.map((slot) => (
                    <div key={slot.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#E1EAF3] bg-[#F1F6FC] px-4 py-2.5">
                      <div>
                        <span className="font-semibold text-[#172B45]">{WEEKDAYS[slot.weekday]}</span>
                        <span className="ml-3 text-xs text-[#64748B]">
                          {slot.startLocalTime} – {slot.endLocalTime}
                        </span>
                      </div>
                      <span className="rounded-full bg-[#EAF3FC] px-3 py-0.5 text-xs font-semibold text-[#1266B1]">
                        {slot.slotMinutes} min slots
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </DashboardCard>

            {/* Add new slot */}
            <DashboardCard title="Add Availability Slot">
              <form onSubmit={handleSave} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">Day of Week</label>
                  <select className="mc-select w-full" value={form.weekday} onChange={(e) => setForm((p) => ({ ...p, weekday: parseInt(e.target.value) }))}>
                    {WEEKDAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">Start Time</label>
                  <input type="time" className="mc-input w-full" value={form.startLocalTime} onChange={(e) => setForm((p) => ({ ...p, startLocalTime: e.target.value }))} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">End Time</label>
                  <input type="time" className="mc-input w-full" value={form.endLocalTime} onChange={(e) => setForm((p) => ({ ...p, endLocalTime: e.target.value }))} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">Slot Length (minutes)</label>
                  <select className="mc-select w-full" value={form.slotMinutes} onChange={(e) => setForm((p) => ({ ...p, slotMinutes: parseInt(e.target.value) }))}>
                    <option value={15}>15 minutes</option>
                    <option value={20}>20 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">Department</label>
                  <select required className="mc-select w-full" value={form.departmentId} onChange={(e) => setForm((p) => ({ ...p, departmentId: e.target.value }))}>
                    {departments.length === 0 && <option value="">No active department</option>}
                    {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                  </select>
                </div>
                <div className="sm:col-span-2 lg:col-span-1 flex items-end">
                  <button type="submit" disabled={saving || !form.departmentId} className="mc-btn-primary flex items-center gap-2 rounded-xl px-5 py-2 text-xs disabled:opacity-50 w-full justify-center">
                    <Save className="h-4 w-4" />
                    {saving ? 'Saving…' : 'Save Availability'}
                  </button>
                </div>
              </form>
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
