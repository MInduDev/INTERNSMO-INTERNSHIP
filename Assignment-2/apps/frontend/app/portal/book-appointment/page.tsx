'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { Button, DashboardCard, ErrorState, LoadingState, SelectInput, TextInput } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName } from '@/lib/format';
import type { AvailableSlot, DepartmentItem, DoctorDirectoryItem } from '@/lib/types';

export default function PatientBookAppointmentPage() {
  const router = useRouter();
  const { user, showToast } = useAuth();

  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [doctors, setDoctors] = useState<DoctorDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [hospitalTimezone, setHospitalTimezone] = useState('UTC');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedStartAt, setSelectedStartAt] = useState('');

  const [form, setForm] = useState({
    departmentId: '',
    doctorId: '',
    date: '',
  });

  useEffect(() => {
    async function loadData() {
      if (!user?.hospitalId) return;
      setLoading(true);
      setError('');
      try {
        const [deptRes, docRes, hospital] = await Promise.all([
          apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500'),
          apiRequest<DoctorDirectoryItem[]>('/hospitals/me/doctors'),
          apiRequest<{ id: string; name: string; timezone: string }>('/hospitals/me/context'),
        ]);
        setDepartments(deptRes.items ?? []);
        setDoctors(Array.isArray(docRes) ? docRes : []);
        setHospitalTimezone(hospital.timezone);
        setForm((current) => ({ ...current, date: localDateToday(hospital.timezone) }));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load booking details.');
      } finally {
        setLoading(false);
      }
    }
    void loadData();
  }, [user?.hospitalId]);

  useEffect(() => {
    setSlots([]);
    setSelectedStartAt('');
    if (!form.departmentId || !form.doctorId || !form.date) return;
    const controller = new AbortController();
    async function loadSlots() {
      setSlotsLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({ doctorId: form.doctorId, departmentId: form.departmentId, from: form.date, to: form.date });
        const available = await apiRequest<AvailableSlot[]>(`/appointments/availability?${params}`, { signal: controller.signal });
        setSlots(available);
      } catch (err: unknown) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Failed to load available appointment times.');
      } finally {
        if (!controller.signal.aborted) setSlotsLoading(false);
      }
    }
    void loadSlots();
    return () => controller.abort();
  }, [form.departmentId, form.doctorId, form.date]);

  async function handleBook(e: React.FormEvent) {
    e.preventDefault();
    const slot = slots.find((candidate) => candidate.startAt === selectedStartAt);
    if (!slot) {
      setError('Choose an available appointment time.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/appointments', {
        method: 'POST',
        body: {
          doctorId: form.doctorId,
          departmentId: form.departmentId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          isEmergency: false,
        },
      });
      showToast('Appointment successfully scheduled.');
      router.push('/portal/appointments');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to book appointment.', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <AppShell allowedRoles={['PATIENT']}>
        <LoadingState label="Loading booking options..." />
      </AppShell>
    );
  }

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="w-full min-w-0 space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Schedule an Appointment</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Select a clinical department, consulting doctor, and date</p>
        </div>

        {error && <ErrorState message={error} />}

        <form onSubmit={handleBook} className="space-y-4">
          <DashboardCard title="Visit Details">
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">Clinical Department <span className="text-[#DC5555]">*</span></label>
                <SelectInput
                  required
                  className="mc-select w-full"
                  value={form.departmentId}
                  onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value, doctorId: '' }))}
                >
                  <option value="">Select specialty...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} (Fee: ₹{d.consultationFee})
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">Consulting Doctor <span className="text-[#DC5555]">*</span></label>
                <SelectInput
                  required
                  className="mc-select w-full"
                  value={form.doctorId}
                  onChange={(e) => setForm((f) => ({ ...f, doctorId: e.target.value }))}
                >
                  <option value="">Choose a doctor...</option>
                  {doctors.filter((d) => d.doctorDepartments.some((link) => link.department.id === form.departmentId && link.department.isActive)).map((d) => (
                    <option key={d.id} value={d.id}>
                      Dr. {fullName(d.user)} - {d.specialization}
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">Date <span className="text-[#DC5555]">*</span></label>
                  <TextInput
                    required
                    type="date"
                    min={localDateToday(hospitalTimezone)}
                    className="mc-input w-full"
                    value={form.date}
                    onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="appointment-slot" className="mb-1 block text-xs font-semibold text-[#64748B]">Available time <span className="text-[#DC5555]">*</span></label>
                  <SelectInput id="appointment-slot" required className="w-full" value={selectedStartAt} onChange={(e) => setSelectedStartAt(e.target.value)} disabled={slotsLoading || slots.length === 0}>
                    <option value="">{slotsLoading ? 'Loading availability...' : !form.departmentId || !form.doctorId ? 'Select a department and doctor first' : slots.length ? 'Choose an available time...' : 'No available times'}</option>
                    {slots.map((slot) => <option key={slot.startAt} value={slot.startAt}>{formatSlot(slot)}</option>)}
                  </SelectInput>
                  <p className="mt-1 text-xs text-[#64748B]">Times are shown in the hospital schedule timezone.</p>
                  {!slotsLoading && form.doctorId && form.date && slots.length === 0 && !error && <p role="status" className="mt-1 text-xs text-[#64748B]">No appointment times are available for this doctor on the selected date.</p>}
                </div>
              </div>
            </div>
          </DashboardCard>

          <div className="flex justify-end gap-3">
            <Button variant="secondary"
              type="button"
              onClick={() => router.back()}
              className="mc-btn-secondary rounded-xl px-5 py-2 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || slotsLoading || !selectedStartAt}
              className="mc-btn-primary flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <CalendarPlus className="h-4 w-4" />
              {saving ? 'Scheduling...' : 'Confirm Appointment'}
            </Button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}

function localDateToday(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function formatSlot(slot: AvailableSlot): string {
  const label = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: slot.timezone }).format(new Date(slot.startAt));
  return `${label} (${slot.timezone})`;
}
