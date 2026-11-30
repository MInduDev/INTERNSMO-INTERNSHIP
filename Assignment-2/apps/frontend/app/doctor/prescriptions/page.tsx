'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Download, Trash2, CheckCircle } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { ApiClientError, apiRequest, getAccessToken } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, fullName } from '@/lib/format';
import type { AppointmentItem, MedicalRecordItem, MedicineItem, PrescriptionRecord } from '@/lib/types';

interface PrescriptionLineInput {
  medicineId: string;
  dosage: string;
  frequency: 'OD' | 'BD' | 'TDS' | 'QID' | 'SOS';
  durationDays: number;
  quantity?: number;
  specialInstructions?: string;
}

export default function DoctorPrescriptionsPage() {
  const { showToast } = useAuth();
  const [prescriptions, setPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [selectedAppointmentId, setSelectedAppointmentId] = useState('');
  const [manualAppointmentId, setManualAppointmentId] = useState('');
  const [manualRecordId, setManualRecordId] = useState('');
  const [lines, setLines] = useState<PrescriptionLineInput[]>([
    { medicineId: '', dosage: '500 mg', frequency: 'BD', durationDays: 5 },
  ]);

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: PrescriptionRecord[]; total: number }>(
        `/prescriptions?page=${p}&pageSize=${pageSize}`
      );
      setPrescriptions(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load prescriptions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(1);
  }, []);

  async function openCreateModal() {
    setShowModal(true);
    setLookupLoading(true);
    setLookupError('');
    try {
      const [apptsRes, medsRes] = await Promise.all([
        apiRequest<{ items: AppointmentItem[] }>('/appointments?page=1&pageSize=50'),
        apiRequest<{ items: MedicineItem[] }>('/pharmacy/medicines?page=1&pageSize=100'),
      ]);
      setAppointments(apptsRes.items ?? []);
      setMedicines(medsRes.items ?? []);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Could not load appointments and medicines.');
    } finally {
      setLookupLoading(false);
    }
  }

  function addLine() {
    setLines((prev) => [...prev, { medicineId: '', dosage: '500 mg', frequency: 'BD', durationDays: 5 }]);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateLine(idx: number, patch: Partial<PrescriptionLineInput>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function handleCreatePrescription(e: React.FormEvent) {
    e.preventDefault();
    let apptId = selectedAppointmentId.trim();
    let recId = manualRecordId.trim();

    if (!apptId && manualAppointmentId.trim()) {
      apptId = manualAppointmentId.trim();
    }

    if (!apptId) {
      showToast('Select an appointment or provide an appointment UUID.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      // If medicalRecordId is not known, fetch from appointment
      if (!recId) {
        try {
          const rec = await apiRequest<MedicalRecordItem>(`/medical-records/appointment/${apptId}`);
          recId = rec.id;
        } catch (err) {
          if (!(err instanceof ApiClientError) || err.code !== 'MEDICAL_RECORD_NOT_FOUND') throw err;
          // If medical record doesn't exist, initialize it
          const created = await apiRequest<MedicalRecordItem>('/medical-records', {
            method: 'POST',
            body: { appointmentId: apptId },
          });
          recId = created.id;
        }
      }

      if (!lines.length || lines.some((l) => !l.medicineId || !l.dosage.trim())) {
        showToast('Please specify medicine and dosage for all prescription lines.', 'error');
        setSubmitting(false);
        return;
      }

      await apiRequest('/prescriptions', {
        method: 'POST',
        body: {
          appointmentId: apptId,
          medicalRecordId: recId,
          items: lines.map((l) => ({
            medicineId: l.medicineId,
            dosage: l.dosage.trim(),
            frequency: l.frequency,
            durationDays: Number(l.durationDays) || 1,
            ...(l.quantity ? { quantity: Number(l.quantity) } : {}),
            ...(l.specialInstructions?.trim() ? { specialInstructions: l.specialInstructions.trim() } : {}),
          })),
        },
      });

      showToast('Prescription signed and issued successfully.');
      setShowModal(false);
      setSelectedAppointmentId('');
      setManualAppointmentId('');
      setManualRecordId('');
      setLines([{ medicineId: '', dosage: '500 mg', frequency: 'BD', durationDays: 5 }]);
      void load(1);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to issue prescription.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDownload(id: string) {
    try {
      const token = getAccessToken();
      const res = await fetch(`/api/v1/prescriptions/${id}/pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) {
        let message = `Prescription download failed (${res.status}).`;
        try {
          const body = await res.json() as { error?: { message?: string } };
          message = body.error?.message ?? message;
        } catch { /* Keep the status-based message for non-JSON errors. */ }
        showToast(message, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `prescription-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Prescription download failed.', 'error');
    }
  }

  const columns: TableColumn<PrescriptionRecord>[] = [
    { key: 'date', header: 'Date', render: (p) => <span className="text-xs">{formatDate(p.createdAt)}</span> },
    { key: 'patient', header: 'Patient', render: (p) => <span>{p.patient ? `${p.patient.user.firstName} ${p.patient.user.lastName}` : '—'}</span> },
    { key: 'items', header: 'Items', render: (p) => <span className="text-xs text-[#64748B]">{p.items.length} medicine{p.items.length !== 1 ? 's' : ''}</span> },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
    {
      key: 'action',
      header: 'Action',
      render: (p) => (
        <button
          type="button"
          onClick={() => handleDownload(p.id)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline"
        >
          <Download className="h-3 w-3" /> PDF
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Prescriptions</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Digitally signed prescriptions issued to patients</p>
          </div>
          <button
            type="button"
            onClick={() => void openCreateModal()}
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" />
            Issue Prescription
          </button>
        </div>

        {loading && <LoadingState label="Loading prescriptions…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Prescriptions (${total})`}>
            <DataTable
              columns={columns}
              rows={prescriptions}
              rowKey={(p) => p.id}
              emptyTitle="No prescriptions yet"
              emptyDescription="Click 'Issue Prescription' to prescribe and sign medication for an encounter."
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}

        {/* Issue Prescription Modal */}
        {showModal && (
          <ModalDialog
            open={showModal}
            title="Issue &amp; Sign Prescription"
            onClose={() => setShowModal(false)}
          >
            {lookupLoading && <LoadingState label="Loading appointments and medicines..." />}
            {lookupError && <ErrorState message={lookupError} onRetry={() => void openCreateModal()} />}
            <form onSubmit={handleCreatePrescription} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Select Appointment / Patient Encounter <span className="text-[#DC5555]">*</span>
                </label>
                <select
                  className="mc-select w-full"
                  value={selectedAppointmentId}
                  onChange={(e) => {
                    setSelectedAppointmentId(e.target.value);
                    if (e.target.value) setManualAppointmentId('');
                  }}
                >
                  <option value="">-- Choose an appointment --</option>
                  {appointments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.patient ? fullName(a.patient.user) : 'Patient'} — {formatDate(a.startAt)} ({a.status})
                    </option>
                  ))}
                </select>
                {!selectedAppointmentId && (
                  <div className="mt-2">
                    <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Or Enter Appointment UUID</label>
                    <input
                      type="text"
                      className="mc-input w-full font-mono text-xs"
                      placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
                      value={manualAppointmentId}
                      onChange={(e) => setManualAppointmentId(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {/* Medication Lines */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#172B45]">Prescription Items</h3>
                  <button
                    type="button"
                    onClick={addLine}
                    className="flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Medicine
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div key={idx} className="rounded-xl border border-[#E1EAF3] bg-[#F1F6FC] p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#172B45]">Item #{idx + 1}</span>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeLine(idx)}
                          className="text-[#DC5555] hover:text-[#DC5555]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Medicine</label>
                        <select
                          required
                          className="mc-select w-full text-xs"
                          value={line.medicineId}
                          onChange={(e) => updateLine(idx, { medicineId: e.target.value })}
                        >
                          <option value="">-- Select medicine --</option>
                          {medicines.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.strength})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Dosage</label>
                        <input
                          required
                          type="text"
                          className="mc-input w-full text-xs"
                          placeholder="e.g. 500 mg, 10 mL"
                          value={line.dosage}
                          onChange={(e) => updateLine(idx, { dosage: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Frequency</label>
                        <select
                          className="mc-select w-full text-xs"
                          value={line.frequency}
                          onChange={(e) => updateLine(idx, { frequency: e.target.value as PrescriptionLineInput['frequency'] })}
                        >
                          <option value="OD">OD (Once daily)</option>
                          <option value="BD">BD (Twice daily)</option>
                          <option value="TDS">TDS (Thrice daily)</option>
                          <option value="QID">QID (Four times daily)</option>
                          <option value="SOS">SOS (As needed)</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Days</label>
                        <input
                          required
                          type="number"
                          min="1"
                          className="mc-input w-full text-xs"
                          value={line.durationDays}
                          onChange={(e) => updateLine(idx, { durationDays: parseInt(e.target.value) || 1 })}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#64748B]">Total Qty</label>
                        <input
                          type="number"
                          min="1"
                          className="mc-input w-full text-xs"
                          placeholder="e.g. 10"
                          value={line.quantity ?? ''}
                          onChange={(e) => updateLine(idx, { quantity: parseInt(e.target.value) || undefined })}
                        />
                      </div>
                    </div>
                    <div>
                      <input
                        type="text"
                        className="mc-input w-full text-xs"
                        placeholder="Special instructions (e.g. after meals)"
                        value={line.specialInstructions ?? ''}
                        onChange={(e) => updateLine(idx, { specialInstructions: e.target.value })}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[#E1EAF3]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || lookupLoading || Boolean(lookupError)}
                  className="mc-btn-primary flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <CheckCircle className="h-4 w-4" />
                  {submitting ? 'Signing…' : 'Sign & Issue Prescription'}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}
      </div>
    </AppShell>
  );
}
