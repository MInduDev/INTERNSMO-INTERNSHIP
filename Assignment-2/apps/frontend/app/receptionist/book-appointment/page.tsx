'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { DepartmentItem, DoctorDirectoryItem } from '@/lib/types';
import { fullName } from '@/lib/format';
import type { AvailableSlot } from '@/lib/types';

export default function ReceptionistBookAppointmentPage() {
  const router = useRouter();
  const { user, showToast } = useAuth();

  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [doctors, setDoctors] = useState<DoctorDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [hospitalTimezone, setHospitalTimezone] = useState('UTC');
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedStartAt, setSelectedStartAt] = useState('');
  const [patientEmail, setPatientEmail] = useState('');
  const [patientLookup, setPatientLookup] = useState('');
  const [patientLookupLoading, setPatientLookupLoading] = useState(false);

  const [form, setForm] = useState({
    patientId: '',
    departmentId: '',
    doctorId: '',
    date: '',
    isEmergency: false,
  });

  useEffect(() => {
    async function initData() {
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
        setError(err instanceof Error ? err.message : 'Failed to load booking dependencies.');
      } finally {
        setLoading(false);
      }
    }
    void initData();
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
        setSlots(await apiRequest<AvailableSlot[]>(`/appointments/availability?${params}`, { signal: controller.signal }));
      } catch (err: unknown) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Failed to load available appointment times.');
      } finally {
        if (!controller.signal.aborted) setSlotsLoading(false);
      }
    }
    void loadSlots();
    return () => controller.abort();
  }, [form.departmentId, form.doctorId, form.date]);

  async function resolvePatient() {
    if (patientLookupLoading) return;
    setPatientLookup('');
    setPatientLookupLoading(true);
    try {
      const params = new URLSearchParams({ email: patientEmail.trim() });
      const patient = await apiRequest<{ id: string; name: string }>(`/patients/search?${params}`);
      setForm((current) => ({ ...current, patientId: patient.id }));
      setPatientLookup(`Patient found: ${patient.name}`);
    } catch (err: unknown) {
      setForm((current) => ({ ...current, patientId: '' }));
      setPatientLookup(err instanceof Error ? err.message : 'Patient lookup failed.');
    } finally {
      setPatientLookupLoading(false);
    }
  }

  async function handleBook(e: React.FormEvent) {
    e.preventDefault();
    const slot = slots.find((candidate) => candidate.startAt === selectedStartAt);
    if (!form.patientId || !slot) {
      setError(!form.patientId ? 'Find and confirm the patient before booking.' : 'Choose an available appointment time.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/appointments', {
        method: 'POST',
        body: {
          patientId: form.patientId,
          doctorId: form.doctorId,
          departmentId: form.departmentId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          isEmergency: form.isEmergency,
        },
      });
      showToast('Appointment successfully booked.');
      router.push('/receptionist/appointments');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Booking failed.', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <AppShell allowedRoles={['RECEPTIONIST']}>
        <LoadingState label="Loading booking console..." />
      </AppShell>
    );
  }

  return (
    <AppShell allowedRoles={['RECEPTIONIST']}>
      <div className="w-full min-w-0 space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Book Patient Appointment</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Schedule an outpatient consultation or emergency visit</p>
        </div>

        {error && <ErrorState message={error} />}

        <form onSubmit={handleBook} className="space-y-5">
          <DashboardCard title="Appointment Parameters">
            <div className="space-y-4">
              <div>
                <label htmlFor="patient-email" className="mb-1 block text-xs font-semibold text-[#64748B]">Patient email <span className="text-[#DC5555]">*</span></label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input id="patient-email" required type="email" className="mc-input min-w-0 flex-1" placeholder="registered patient email" value={patientEmail} onChange={(e) => { setPatientEmail(e.target.value); setForm((f) => ({ ...f, patientId: '' })); setPatientLookup(''); }} />
                  <button type="button" onClick={() => void resolvePatient()} disabled={!patientEmail.trim() || patientLookupLoading} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">{patientLookupLoading ? 'Searching…' : 'Find patient'}</button>
                </div>
                {patientLookup && <p role="status" className="mt-1 text-xs text-[#64748B]">{patientLookup}</p>}
                {form.patientId && <p className="mt-1 text-xs font-semibold text-emerald-700">Patient confirmed for this hospital.</p>}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">
                    Department <span className="text-[#DC5555]">*</span>
                  </label>
                  <select
                    required
                    className="mc-select w-full"
                    value={form.departmentId}
                    onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value, doctorId: '' }))}
                  >
                    <option value="">Select department...</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">
                    Doctor <span className="text-[#DC5555]">*</span>
                  </label>
                  <select
                    required
                    className="mc-select w-full"
                    value={form.doctorId}
                    onChange={(e) => setForm((f) => ({ ...f, doctorId: e.target.value }))}
                  >
                    <option value="">Select doctor...</option>
                    {doctors.filter((doc) => doc.doctorDepartments.some((link) => link.department.id === form.departmentId && link.department.isActive)).map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        Dr. {fullName(doc.user)} ({doc.specialization})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#64748B]">
                    Date <span className="text-[#DC5555]">*</span>
                  </label>
                  <input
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
                  <select id="appointment-slot" required className="mc-select w-full" value={selectedStartAt} onChange={(e) => setSelectedStartAt(e.target.value)} disabled={slotsLoading || slots.length === 0}>
                    <option value="">{slotsLoading ? 'Loading availability...' : slots.length ? 'Choose an available time...' : 'No available times'}</option>
                    {slots.map((slot) => <option key={slot.startAt} value={slot.startAt}>{formatSlot(slot)}</option>)}
                  </select>
                  <p className="mt-1 text-xs text-[#64748B]">Times are shown in the hospital schedule timezone.</p>
                  {!slotsLoading && form.doctorId && form.date && slots.length === 0 && !error && <p role="status" className="mt-1 text-xs text-[#64748B]">No appointment times are available for this doctor on the selected date.</p>}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-[#172B45]">
                <input
                  type="checkbox"
                  checked={form.isEmergency}
                  onChange={(e) => setForm((f) => ({ ...f, isEmergency: e.target.checked }))}
                />
                <span className="text-[#DC5555] font-semibold">Priority / Emergency Consultation</span>
              </label>
            </div>
          </DashboardCard>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="mc-btn-secondary rounded-xl px-5 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || slotsLoading || !selectedStartAt || !form.patientId}
              className="mc-btn-primary flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <CalendarPlus className="h-4 w-4" />
              {saving ? 'Confirming...' : 'Book Appointment'}
            </button>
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
