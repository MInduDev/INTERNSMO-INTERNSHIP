'use client';

import React, { useEffect, useState, use } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Save, FileText, Activity, AlertCircle, Plus, Pill, FlaskConical, Paperclip, Download, History, Edit3, UploadCloud } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState, ModalDialog, StatusBadge } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem, MedicalRecordEntryItem, MedicalRecordItem } from '@/lib/types';

interface EncounterParams {
  appointmentId: string;
}

export default function DoctorEncounterPage({ params }: { params: Promise<EncounterParams> }) {
  const resolvedParams = use(params);
  const appointmentId = resolvedParams.appointmentId;
  const router = useRouter();
  const { showToast } = useAuth();

  const [appointment, setAppointment] = useState<AppointmentItem | null>(null);
  const [medicalRecord, setMedicalRecord] = useState<MedicalRecordItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Vitals form
  const [vitals, setVitals] = useState({
    bpSystolic: '120',
    bpDiastolic: '80',
    pulse: '72',
    temperature: '37.0',
    spo2: '98',
    height: '170',
    weight: '68',
  });

  // Clinical notes
  const [notes, setNotes] = useState({
    chiefComplaint: '',
    clinicalFindings: '',
    diagnosis: '',
    treatmentPlan: '',
  });

  // Attachments and Amendments
  const [selectedEntryForAmendment, setSelectedEntryForAmendment] = useState<MedicalRecordEntryItem | null>(null);
  const [amendmentForm, setAmendmentForm] = useState({ targetFieldPath: 'text', reason: '', correctedValue: '' });
  const [amending, setAmending] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setError('');
      try {
        const appt = await apiRequest<AppointmentItem>(`/appointments/${appointmentId}`);
        setAppointment(appt);

        // Fetch or create medical record
        try {
          const rec = await apiRequest<MedicalRecordItem>(`/medical-records/appointment/${appointmentId}`);
          setMedicalRecord(rec);
          if (rec.entries && rec.entries.length > 0) {
            // Populate form with existing entries if available
            for (const entry of rec.entries) {
              const payload = (entry.currentPayload ?? entry.payload) as Record<string, unknown> | undefined;
              if (entry.entryType === 'CHIEF_COMPLAINT' && typeof payload?.text === 'string') {
                setNotes((prev) => ({ ...prev, chiefComplaint: payload.text as string }));
              } else if (entry.entryType === 'CONFIRMED_DIAGNOSIS' && Array.isArray(payload?.diagnoses)) {
                const names = (payload.diagnoses as Array<{ name?: string }>).map((d) => d.name).filter(Boolean).join(', ');
                if (names) setNotes((prev) => ({ ...prev, diagnosis: names }));
              } else if (entry.entryType === 'TREATMENT_PLAN' && typeof payload?.plan === 'string') {
                setNotes((prev) => ({ ...prev, treatmentPlan: payload.plan as string }));
              } else if (entry.entryType === 'VITALS' && payload) {
                setVitals((prev) => ({
                  ...prev,
                  bpSystolic: payload.systolicMmHg != null ? String(payload.systolicMmHg) : prev.bpSystolic,
                  bpDiastolic: payload.diastolicMmHg != null ? String(payload.diastolicMmHg) : prev.bpDiastolic,
                  pulse: payload.pulseBpm != null ? String(payload.pulseBpm) : prev.pulse,
                  temperature: payload.temperatureC != null ? String(payload.temperatureC) : prev.temperature,
                  spo2: payload.spo2Percent != null ? String(payload.spo2Percent) : prev.spo2,
                  height: payload.heightCm != null ? String(payload.heightCm) : prev.height,
                  weight: payload.weightKg != null ? String(payload.weightKg) : prev.weight,
                }));
              }
            }
          }
        } catch {
          // Record may not be initialized yet
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load encounter.');
      } finally {
        setLoading(false);
      }
    }
    void loadData();
  }, [appointmentId]);

  async function handleSaveEncounter(e: React.FormEvent) {
    e.preventDefault();
    if (!appointment) return;
    setSaving(true);
    try {
      // 1. Initialize or get record
      let recordId = medicalRecord?.id;
      if (!recordId) {
        const created = await apiRequest<MedicalRecordItem>('/medical-records', {
          method: 'POST',
          body: {
            appointmentId: appointment.id,
          },
        });
        recordId = created.id;
        setMedicalRecord(created);
      }

      // 2. Add vitals entry if any vital measurement is provided
      const vitalsPayload: Record<string, number> = {};
      if (vitals.bpSystolic) vitalsPayload.systolicMmHg = Number(vitals.bpSystolic);
      if (vitals.bpDiastolic) vitalsPayload.diastolicMmHg = Number(vitals.bpDiastolic);
      if (vitals.pulse) vitalsPayload.pulseBpm = Math.round(Number(vitals.pulse));
      if (vitals.temperature) vitalsPayload.temperatureC = Number(vitals.temperature);
      if (vitals.spo2) vitalsPayload.spo2Percent = Number(vitals.spo2);
      if (vitals.height) vitalsPayload.heightCm = Number(vitals.height);
      if (vitals.weight) vitalsPayload.weightKg = Number(vitals.weight);

      if (Object.keys(vitalsPayload).length > 0) {
        await apiRequest(`/medical-records/${recordId}/entries`, {
          method: 'POST',
          body: {
            entryType: 'VITALS',
            vitals: vitalsPayload,
          },
        });
      }

      // 3. Add chief complaint
      if (notes.chiefComplaint?.trim()) {
        await apiRequest(`/medical-records/${recordId}/entries`, {
          method: 'POST',
          body: {
            entryType: 'CHIEF_COMPLAINT',
            payload: { text: notes.chiefComplaint.trim() },
          },
        });
      }

      // 4. Add diagnosis
      if (notes.diagnosis?.trim()) {
        await apiRequest(`/medical-records/${recordId}/entries`, {
          method: 'POST',
          body: {
            entryType: 'CONFIRMED_DIAGNOSIS',
            payload: { diagnoses: [{ name: notes.diagnosis.trim() }] },
          },
        });
      }

      // 5. Add treatment plan
      if (notes.treatmentPlan?.trim()) {
        await apiRequest(`/medical-records/${recordId}/entries`, {
          method: 'POST',
          body: {
            entryType: 'TREATMENT_PLAN',
            payload: { plan: notes.treatmentPlan.trim() },
          },
        });
      }

      showToast('Encounter notes saved successfully.');
      // Refresh record
      if (appointment) {
        const refreshed = await apiRequest<MedicalRecordItem>(`/medical-records/appointment/${appointment.id}`);
        setMedicalRecord(refreshed);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save encounter.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadAttachment(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !appointment) return;
    if (file.size > 20 * 1024 * 1024) {
      showToast('File size exceeds the 20 MB limit.', 'error');
      return;
    }

    setUploadingAttachment(true);
    try {
      let recordId = medicalRecord?.id;
      if (!recordId) {
        const created = await apiRequest<MedicalRecordItem>('/medical-records', {
          method: 'POST',
          body: { appointmentId: appointment.id },
        });
        recordId = created.id;
        setMedicalRecord(created);
      }

      const formData = new FormData();
      formData.append('file', file);
      await apiRequest(`/medical-records/${recordId}/attachments`, {
        method: 'POST',
        body: formData,
        isFormData: true,
      });

      showToast('Clinical attachment uploaded successfully.');
      if (appointment) {
        const refreshed = await apiRequest<MedicalRecordItem>(`/medical-records/appointment/${appointment.id}`);
        setMedicalRecord(refreshed);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to upload attachment.', 'error');
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
    }
  }

  async function handleDownloadAttachment(attachmentId: string, filename: string) {
    if (!medicalRecord) return;
    try {
      const { blob } = await apiDownloadBlob(`/medical-records/${medicalRecord.id}/attachments/${attachmentId}`);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  }

  async function handleSaveAmendment(e: React.FormEvent) {
    e.preventDefault();
    if (!medicalRecord || !selectedEntryForAmendment) return;
    setAmending(true);
    try {
      let parsedValue: unknown = amendmentForm.correctedValue;
      try {
        parsedValue = JSON.parse(amendmentForm.correctedValue);
      } catch {
        // If not valid JSON, use the raw string
        parsedValue = amendmentForm.correctedValue;
      }

      await apiRequest(`/medical-records/${medicalRecord.id}/entries/${selectedEntryForAmendment.id}/amendments`, {
        method: 'POST',
        body: {
          targetFieldPath: amendmentForm.targetFieldPath.trim(),
          correctedValue: parsedValue,
          reason: amendmentForm.reason.trim(),
        },
      });
      showToast('Clinical amendment recorded in audit log.');
      setSelectedEntryForAmendment(null);
      setAmendmentForm({ targetFieldPath: 'text', reason: '', correctedValue: '' });
      if (appointment) {
        const refreshed = await apiRequest<MedicalRecordItem>(`/medical-records/appointment/${appointment.id}`);
        setMedicalRecord(refreshed);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save amendment.', 'error');
    } finally {
      setAmending(false);
    }
  }

  async function handleCompleteAppointment() {
    if (!appointment) return;
    try {
      await apiRequest(`/appointments/${appointment.id}/status`, {
        method: 'PATCH',
        body: { status: 'COMPLETED' },
      });
      showToast('Appointment completed successfully.');
      router.push('/doctor/appointments');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to complete appointment.', 'error');
    }
  }

  if (loading) {
    return (
      <AppShell allowedRoles={['DOCTOR']}>
        <LoadingState label="Loading EMR workspace..." />
      </AppShell>
    );
  }

  if (error || !appointment) {
    return (
      <AppShell allowedRoles={['DOCTOR']}>
        <div className="space-y-4">
          <button onClick={() => router.back()} className="flex items-center gap-1.5 text-xs font-semibold text-[#1266B1] hover:underline">
            <ArrowLeft className="h-4 w-4" /> Back to appointments
          </button>
          <ErrorState message={error || 'Appointment not found.'} />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E1EAF3] pb-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/doctor/appointments')}
              className="rounded-xl border border-[#E1EAF3] bg-white p-2 text-[#172B45] hover:bg-[#F1F6FC]"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-[#172B45]">
                  EMR Encounter: {appointment.patient ? fullName(appointment.patient.user) : 'Patient'}
                </h1>
                <StatusBadge status={appointment.status} />
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Scheduled: {formatDateTime(appointment.startAt)} · Department: {appointment.department?.name}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            {appointment.status === 'CONFIRMED' && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await apiRequest<MedicalRecordItem>('/medical-records', {
                      method: 'POST',
                      body: { appointmentId: appointment.id },
                    });
                    setMedicalRecord(res);
                    setAppointment((prev) => prev ? { ...prev, status: 'IN_PROGRESS' } : null);
                    showToast('Encounter started and record created.');
                  } catch (err: unknown) {
                    showToast(err instanceof Error ? err.message : 'Failed to start encounter.', 'error');
                  }
                }}
                className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold shadow-sm"
              >
                Start Encounter
              </button>
            )}
            <Link
              href="/doctor/prescriptions"
              className="rounded-xl border border-[#E1EAF3] bg-white px-3 py-2 text-xs font-semibold text-[#1266B1] hover:bg-[#F1F6FC]"
            >
              Prescriptions
            </Link>
            <Link
              href="/doctor/lab-orders"
              className="rounded-xl border border-[#E1EAF3] bg-white px-3 py-2 text-xs font-semibold text-[#1266B1] hover:bg-[#F1F6FC]"
            >
              Lab Orders
            </Link>
            <button
              type="button"
              onClick={handleCompleteAppointment}
              className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#172B45] hover:bg-[#F1F6FC]"
            >
              Complete Visit
            </button>
          </div>
        </div>

        {/* Clinical Workspace Form */}
        <form onSubmit={handleSaveEncounter} className="space-y-5">
          {/* Patient Vitals */}
          <DashboardCard title="Vitals &amp; Biometrics" subtitle="Record current vital signs">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">BP Systolic (mmHg)</label>
                <input
                  type="number"
                  className="mc-input w-full"
                  value={vitals.bpSystolic}
                  onChange={(e) => setVitals((v) => ({ ...v, bpSystolic: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">BP Diastolic (mmHg)</label>
                <input
                  type="number"
                  className="mc-input w-full"
                  value={vitals.bpDiastolic}
                  onChange={(e) => setVitals((v) => ({ ...v, bpDiastolic: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Pulse (bpm)</label>
                <input
                  type="number"
                  className="mc-input w-full"
                  value={vitals.pulse}
                  onChange={(e) => setVitals((v) => ({ ...v, pulse: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Temp (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  className="mc-input w-full"
                  placeholder="37.0"
                  value={vitals.temperature}
                  onChange={(e) => setVitals((v) => ({ ...v, temperature: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">SpO2 (%)</label>
                <input
                  type="number"
                  className="mc-input w-full"
                  value={vitals.spo2}
                  onChange={(e) => setVitals((v) => ({ ...v, spo2: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Height (cm)</label>
                <input
                  type="number"
                  className="mc-input w-full"
                  value={vitals.height}
                  onChange={(e) => setVitals((v) => ({ ...v, height: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#64748B]">Weight (kg)</label>
                <input
                  type="number"
                  step="0.1"
                  className="mc-input w-full"
                  value={vitals.weight}
                  onChange={(e) => setVitals((v) => ({ ...v, weight: e.target.value }))}
                />
              </div>
            </div>
          </DashboardCard>

          {/* Clinical Assessment */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <DashboardCard title="Chief Complaint &amp; History">
              <textarea
                className="mc-textarea w-full"
                rows={4}
                placeholder="Patient's primary symptoms, duration, and clinical history..."
                value={notes.chiefComplaint}
                onChange={(e) => setNotes((n) => ({ ...n, chiefComplaint: e.target.value }))}
              />
            </DashboardCard>

            <DashboardCard title="Examination &amp; Findings">
              <textarea
                className="mc-textarea w-full"
                rows={4}
                placeholder="Physical examination notes, systemic findings..."
                value={notes.clinicalFindings}
                onChange={(e) => setNotes((n) => ({ ...n, clinicalFindings: e.target.value }))}
              />
            </DashboardCard>
          </div>

          {/* Diagnosis & Plan */}
          <DashboardCard title="Diagnosis &amp; Management Plan">
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">Diagnosis / ICD-10</label>
                <input
                  type="text"
                  className="mc-input w-full"
                  placeholder="e.g. Essential Hypertension (I10), Type 2 Diabetes (E11)"
                  value={notes.diagnosis}
                  onChange={(e) => setNotes((n) => ({ ...n, diagnosis: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">Treatment &amp; Care Plan</label>
                <textarea
                  className="mc-textarea w-full"
                  rows={3}
                  placeholder="Prescription guidelines, lifestyle modifications, follow-up advice..."
                  value={notes.treatmentPlan}
                  onChange={(e) => setNotes((n) => ({ ...n, treatmentPlan: e.target.value }))}
                />
              </div>
            </div>
          </DashboardCard>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="mc-btn-primary flex items-center gap-2 rounded-xl px-6 py-2.5 text-xs font-semibold disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving Encounter...' : 'Save Encounter Notes'}
            </button>
          </div>
        </form>

        {/* Clinical Attachments Section (WF-012) */}
        <DashboardCard
          title="Clinical Attachments &amp; Scans"
          subtitle="Upload or stream private scans, imaging, or documents (max 20 MB)"
          action={
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#E1EAF3] bg-white px-3 py-1.5 text-xs font-semibold text-[#1266B1] shadow-sm hover:bg-[#F1F6FC]">
              <UploadCloud className="h-4 w-4" />
              {uploadingAttachment ? 'Uploading…' : 'Upload File'}
              <input
                type="file"
                className="hidden"
                accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff"
                disabled={uploadingAttachment}
                onChange={handleUploadAttachment}
              />
            </label>
          }
        >
          {medicalRecord?.attachments && medicalRecord.attachments.length > 0 ? (
            <div className="divide-y divide-[#E1EAF3]">
              {medicalRecord.attachments.map((att) => (
                <div key={att.id} className="flex items-center justify-between py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Paperclip className="h-4 w-4 text-[#64748B]" />
                    <div>
                      <p className="text-xs font-semibold text-[#172B45]">{att.originalFileName}</p>
                      <p className="text-[11px] text-[#64748B]">
                        {(att.byteSize / 1024).toFixed(1)} KB · {att.mimeType} · {formatDate(att.createdAt)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadAttachment(att.id, att.originalFileName)}
                    className="flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#1266B1] hover:bg-[#F1F6FC]"
                  >
                    <Download className="h-3.5 w-3.5" /> Download
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-[#64748B]">No clinical attachments uploaded for this encounter yet.</p>
          )}
        </DashboardCard>

        {/* Clinical History & Amendments Section (WF-011) */}
        {medicalRecord?.entries && medicalRecord.entries.length > 0 && (
          <DashboardCard
            title="Recorded Clinical Documentation &amp; Auditable Amendments"
            subtitle="Immutable entries with chronological corrections and change reasons"
          >
            <div className="space-y-4">
              {medicalRecord.entries.map((entry) => (
                <div key={entry.id} className="rounded-xl border border-[#E1EAF3] bg-[#fafcff] p-4">
                  <div className="flex items-center justify-between border-b border-[#E1EAF3] pb-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#e8f1ff] px-2 py-0.5 font-mono text-[11px] font-bold text-[#1266B1]">
                        {entry.entryType}
                      </span>
                      <span className="text-[11px] text-[#64748B]">{formatDateTime(entry.capturedAt)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedEntryForAmendment(entry);
                        setAmendmentForm({
                          targetFieldPath: entry.entryType === 'CONFIRMED_DIAGNOSIS' ? 'diagnoses' : entry.entryType === 'TREATMENT_PLAN' ? 'plan' : 'text',
                          reason: '',
                          correctedValue: JSON.stringify(entry.currentPayload ?? entry.payload, null, 2),
                        });
                      }}
                      className="flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#172B45] hover:bg-[#f1f5f9]"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-[#1266B1]" /> Amend Entry
                    </button>
                  </div>

                  <div className="mt-2.5 text-xs text-[#172B45]">
                    <pre className="overflow-x-auto rounded bg-white p-2.5 font-mono text-[11px] text-[#64748B] border border-[#E1EAF3]">
                      {JSON.stringify(entry.currentPayload ?? entry.payload, null, 2)}
                    </pre>
                  </div>

                  {entry.amendments && entry.amendments.length > 0 && (
                    <div className="mt-3 border-t border-[#E1EAF3] pt-2">
                      <div className="flex items-center gap-1 text-[11px] font-bold text-[#E9A23B]">
                        <History className="h-3.5 w-3.5" /> Amendment History ({entry.amendments.length})
                      </div>
                      <div className="mt-1.5 space-y-2">
                        {entry.amendments.map((amend) => (
                          <div key={amend.id} className="rounded border border-[#FFF4E2] bg-[#FFF4E2] p-2 text-xs">
                            <p className="font-semibold text-[#E9A23B]">Field: {amend.targetFieldPath} · Reason: {amend.reason}</p>
                            <p className="text-[11px] text-[#E9A23B]">Recorded at: {formatDateTime(amend.createdAt)}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </DashboardCard>
        )}

        {/* Modal Dialog for Recording Amendment */}
        {selectedEntryForAmendment && (
          <ModalDialog
            open={Boolean(selectedEntryForAmendment)}
            title={`Amend Clinical Entry (${selectedEntryForAmendment.entryType})`}
            onClose={() => setSelectedEntryForAmendment(null)}
          >
            <form onSubmit={handleSaveAmendment} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Target Field Path <span className="text-[#DC5555]">*</span>
                </label>
                <input
                  required
                  type="text"
                  className="mc-input w-full"
                  value={amendmentForm.targetFieldPath}
                  onChange={(e) => setAmendmentForm((f) => ({ ...f, targetFieldPath: e.target.value }))}
                  placeholder="e.g. text, diagnoses, plan"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Reason for Amendment <span className="text-[#DC5555]">*</span>
                </label>
                <input
                  required
                  type="text"
                  className="mc-input w-full"
                  value={amendmentForm.reason}
                  onChange={(e) => setAmendmentForm((f) => ({ ...f, reason: e.target.value }))}
                  placeholder="Clinical reason for correction or refinement..."
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#172B45]">
                  Corrected Value (JSON / text) <span className="text-[#DC5555]">*</span>
                </label>
                <textarea
                  required
                  rows={4}
                  className="mc-textarea w-full font-mono text-xs"
                  value={amendmentForm.correctedValue}
                  onChange={(e) => setAmendmentForm((f) => ({ ...f, correctedValue: e.target.value }))}
                  placeholder="Enter corrected value..."
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedEntryForAmendment(null)}
                  className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F1F6FC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={amending}
                  className="mc-btn-primary rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {amending ? 'Recording Amendment…' : 'Record Amendment'}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}
      </div>
    </AppShell>
  );
}
