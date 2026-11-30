'use client';

import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle, XCircle } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem, AvailableSlot } from '@/lib/types';

export default function ReceptionistAppointmentsPage() {
  const { showToast } = useAuth();
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [availableSlots, setAvailableSlots] = useState<AvailableSlot[]>([]);
  const [selectedStartAt, setSelectedStartAt] = useState('');
  const [slotLoading, setSlotLoading] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleError, setRescheduleError] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const pageSize = 15;

  async function loadAvailableSlots(appointment: AppointmentItem, date: string) {
    setAvailableSlots([]);
    setSelectedStartAt('');
    setRescheduleError('');
    if (!date) return;
    setSlotLoading(true);
    try {
      const params = new URLSearchParams({
        doctorId: appointment.doctorId,
        departmentId: appointment.departmentId,
        from: date,
        to: date,
      });
      const slots = await apiRequest<AvailableSlot[]>(`/appointments/availability?${params}`);
      setAvailableSlots(slots);
    } catch (err: unknown) {
      setRescheduleError(err instanceof Error ? err.message : 'Failed to load available appointment slots.');
    } finally {
      setSlotLoading(false);
    }
  }

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      const res = await apiRequest<{ items: AppointmentItem[]; total: number }>(`/appointments?${params}`);
      setAppointments(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadData(1); }, []);

  async function updateStatus(id: string, status: string) {
    try {
      await apiRequest(`/appointments/${id}/status`, {
        method: 'PATCH',
        body: { status },
      });
      showToast(`Appointment marked as ${status.toLowerCase()}.`);
      void loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update status.', 'error');
    }
  }

  function openReschedule(appointment: AppointmentItem) {
    const dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: appointment.scheduledTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(appointment.startAt));
    const datePart = (type: string) => dateParts.find((part) => part.type === type)?.value ?? '';
    const localDate = `${datePart('year')}-${datePart('month')}-${datePart('day')}`;
    setRescheduleTarget(appointment);
    setRescheduleDate(localDate);
    setRescheduleReason('');
    void loadAvailableSlots(appointment, localDate);
  }

  function closeReschedule() {
    setRescheduleTarget(null);
    setAvailableSlots([]);
    setSelectedStartAt('');
    setRescheduleError('');
  }

  async function handleReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    const slot = availableSlots.find((candidate) => candidate.startAt === selectedStartAt);
    if (!slot) {
      setRescheduleError('Select an available appointment slot.');
      return;
    }
    setRescheduling(true);
    setRescheduleError('');
    try {
      await apiRequest(`/appointments/${rescheduleTarget.id}/reschedule`, {
        method: 'PATCH',
        body: {
          doctorId: rescheduleTarget.doctorId,
          departmentId: rescheduleTarget.departmentId,
          startAt: slot.startAt,
          endAt: slot.endAt,
          ...(rescheduleReason.trim() ? { reason: rescheduleReason.trim() } : {}),
        },
      });
      showToast('Appointment rescheduled.');
      closeReschedule();
      await loadData(page);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to reschedule appointment.';
      setRescheduleError(message);
      showToast(message, 'error');
    } finally {
      setRescheduling(false);
    }
  }

  const columns: TableColumn<AppointmentItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => <span className="font-medium text-[#172B45]">{a.patient ? fullName(a.patient.user) : '—'}</span>,
    },
    {
      key: 'doctor',
      header: 'Doctor',
      render: (a) => <span>Dr. {a.doctor ? fullName(a.doctor.user) : '—'}</span>,
    },
    {
      key: 'dept',
      header: 'Department',
      render: (a) => <span className="text-xs">{a.department?.name ?? '—'}</span>,
    },
    {
      key: 'time',
      header: 'Scheduled Slot',
      render: (a) => <span className="text-xs">{formatDateTime(a.startAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <StatusBadge status={a.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (a) => (
        <div className="flex items-center gap-2">
          {(a.status === 'PENDING' || a.status === 'CONFIRMED') && (
            <button
              type="button"
              onClick={() => openReschedule(a)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline"
            >
              <CalendarClock className="h-3.5 w-3.5" /> Reschedule
            </button>
          )}
          {a.status === 'PENDING' && (
            <button
              onClick={() => updateStatus(a.id, 'CONFIRMED')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#20A36B] hover:underline"
            >
              <CheckCircle className="h-3.5 w-3.5" /> Confirm
            </button>
          )}
          {a.status !== 'CANCELLED' && a.status !== 'COMPLETED' && (
            <button
              onClick={() => updateStatus(a.id, 'CANCELLED')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC5555] hover:underline"
            >
              <XCircle className="h-3.5 w-3.5" /> Cancel
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['RECEPTIONIST']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Appointment Desk</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Verify check-ins, manage confirmations and schedules</p>
        </div>

        {loading && <LoadingState label="Loading appointments..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Appointments (${total})`}>
            <DataTable
              columns={columns}
              rows={appointments}
              rowKey={(a) => a.id}
              emptyTitle="No appointments found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>
      <ModalDialog
        open={Boolean(rescheduleTarget)}
        title={`Reschedule Appointment${rescheduleTarget ? ` #${rescheduleTarget.id.slice(0, 8)}` : ''}`}
        onClose={closeReschedule}
      >
        {rescheduleTarget && (
          <form onSubmit={handleReschedule} className="space-y-4">
            <p className="text-xs text-[#64748B]">
              Choose a new available slot for {fullName(rescheduleTarget.patient.user)} with Dr. {fullName(rescheduleTarget.doctor.user)}.
            </p>
            <div>
              <label htmlFor="reschedule-date" className="mb-1 block text-xs font-semibold text-[#64748B]">Appointment date</label>
              <input
                id="reschedule-date"
                type="date"
                required
                className="mc-input w-full"
                value={rescheduleDate}
                onChange={(e) => {
                  setRescheduleDate(e.target.value);
                  void loadAvailableSlots(rescheduleTarget, e.target.value);
                }}
              />
            </div>
            <div>
              <label htmlFor="reschedule-slot" className="mb-1 block text-xs font-semibold text-[#64748B]">Available time</label>
              <select
                id="reschedule-slot"
                required
                className="mc-input w-full"
                value={selectedStartAt}
                onChange={(e) => setSelectedStartAt(e.target.value)}
                disabled={slotLoading || availableSlots.length === 0}
              >
                <option value="">{slotLoading ? 'Loading available times...' : 'Select a time'}</option>
                {availableSlots.map((slot) => (
                  <option key={slot.startAt} value={slot.startAt}>
                    {new Intl.DateTimeFormat(undefined, { timeZone: slot.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(slot.startAt))}
                  </option>
                ))}
              </select>
              {!slotLoading && availableSlots.length === 0 && !rescheduleError && (
                <p className="mt-1 text-xs text-[#64748B]">No available times for this date.</p>
              )}
            </div>
            <div>
              <label htmlFor="reschedule-reason" className="mb-1 block text-xs font-semibold text-[#64748B]">Reason (optional)</label>
              <textarea
                id="reschedule-reason"
                rows={2}
                maxLength={500}
                className="mc-textarea w-full"
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
              />
            </div>
            {rescheduleError && <p role="alert" className="text-xs font-medium text-[#DC5555]">{rescheduleError}</p>}
            <div className="flex justify-end gap-2.5">
              <button type="button" onClick={closeReschedule} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
              <button
                type="submit"
                disabled={rescheduling || slotLoading || availableSlots.length === 0}
                className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {rescheduling ? 'Rescheduling...' : 'Confirm Reschedule'}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </AppShell>
  );
}
