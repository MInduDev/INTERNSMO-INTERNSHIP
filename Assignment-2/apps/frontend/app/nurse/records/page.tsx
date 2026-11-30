'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface MedicalRecordItem {
  id: string;
  createdAt: string;
  entries?: unknown[];
  attachments?: unknown[];
}

interface MedicalRecordEnvelope {
  items: MedicalRecordItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export default function NurseRecordsPage() {
  const [records, setRecords] = useState<MedicalRecordItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');
  const [patientId, setPatientId] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;
  const [assigned, setAssigned] = useState<Array<{ patient: { id: string; user: { firstName: string; lastName: string } } }>>([]);
  const [assignmentLoading, setAssignmentLoading] = useState(true);
  const [assignmentError, setAssignmentError] = useState('');
  const [location, setLocation] = useState<{ code?: string; name?: string; label?: string; floorLabel?: string } | null>(null);
  const [recordId, setRecordId] = useState('');
  const [vitals, setVitals] = useState({ pulseBpm: '', temperatureC: '', spo2Percent: '' });
  const [savingVitals, setSavingVitals] = useState(false);
  const [medication, setMedication] = useState({ prescriptionId: '', prescriptionItemId: '', patientId: '', status: 'GIVEN', reason: '' });
  const [correction, setCorrection] = useState({ administrationId: '', status: 'GIVEN', reason: '', correctionReason: '' });

  async function createAdministration(event: React.FormEvent) {
    event.preventDefault();
    if (medication.status === 'NOT_GIVEN' && !medication.reason.trim()) {
      setError('NOT_GIVEN requires a reason.');
      return;
    }
    try {
      await apiRequest('/prescriptions/administrations', {
        method: 'POST',
        body: {
          prescriptionId: medication.prescriptionId,
          prescriptionItemId: medication.prescriptionItemId,
          patientId: medication.patientId,
          status: medication.status,
          ...(medication.reason.trim() ? { reason: medication.reason.trim() } : {}),
        },
      });
      setValidation('Medication administration recorded successfully.');
      setMedication({ prescriptionId: '', prescriptionItemId: '', patientId: '', status: 'GIVEN', reason: '' });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to record medication administration');
    }
  }

  async function correctAdministration(event: React.FormEvent) {
    event.preventDefault();
    if (!correction.correctionReason.trim()) {
      setError('A correction reason is required.');
      return;
    }
    try {
      await apiRequest(`/prescriptions/administrations/${correction.administrationId}/corrections`, {
        method: 'POST',
        body: {
          status: correction.status,
          correctionReason: correction.correctionReason.trim(),
          ...(correction.reason.trim() ? { reason: correction.reason.trim() } : {}),
        },
      });
      setValidation('Medication correction recorded successfully.');
      setCorrection({ administrationId: '', status: 'GIVEN', reason: '', correctionReason: '' });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to record medication correction');
    }
  }

  useEffect(() => {
    apiRequest<Array<{ patient: { id: string; user: { firstName: string; lastName: string } } }>>('/hospitals/me/nurse-assigned-patients')
      .then(setAssigned)
      .catch((caught: unknown) => setAssignmentError(caught instanceof Error ? caught.message : 'Failed to load assigned patients.'))
      .finally(() => setAssignmentLoading(false));
  }, []);

  async function loadLocation(id: string) {
    setPatientId(id);
    try {
      const result = await apiRequest<{ location: { code?: string; name?: string; label?: string; floorLabel?: string } | null }>(`/hospitals/me/nurse-assigned-patients/${id}/location`);
      setLocation(result.location);
    } catch (caught) {
      setLocation(null);
      setError(caught instanceof Error ? caught.message : 'Failed to load patient location');
    }
  }

  async function appendVitals(event: React.FormEvent) {
    event.preventDefault();
    if (!recordId) { setValidation('Enter the in-progress encounter medical record UUID.'); return; }
    setSavingVitals(true);
    setValidation('');
    setError('');
    try {
      await apiRequest(`/medical-records/${recordId}/entries`, {
        method: 'POST',
        body: {
          entryType: 'VITALS',
          vitals: {
            ...(vitals.pulseBpm ? { pulseBpm: Number(vitals.pulseBpm) } : {}),
            ...(vitals.temperatureC ? { temperatureC: Number(vitals.temperatureC) } : {}),
            ...(vitals.spo2Percent ? { spo2Percent: Number(vitals.spo2Percent) } : {}),
          },
        },
      });
      setVitals({ pulseBpm: '', temperatureC: '', spo2Percent: '' });
      setValidation('Vitals recorded successfully.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to record vitals');
    } finally {
      setSavingVitals(false);
    }
  }

  async function loadRecords(p = 1) {
    const normalizedId = patientId.trim();
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(normalizedId)) {
      setValidation('Enter a valid Patient UUID.');
      setRecords([]);
      setTotal(0);
      return;
    }

    setLoading(true);
    setError('');
    setValidation('');
    try {
      const result = await apiRequest<MedicalRecordEnvelope>(`/medical-records/${normalizedId}?page=${p}&pageSize=${pageSize}`);
      setRecords(result.items ?? []);
      setTotal(result.total ?? 0);
      setPage(result.page ?? p);
    } catch (caught) {
      setRecords([]);
      setTotal(0);
      setError(caught instanceof Error ? caught.message : 'Failed to load patient records');
    } finally {
      setLoading(false);
    }
  }

  const columns: TableColumn<MedicalRecordItem>[] = [
    {
      key: 'record',
      header: 'Record ID',
      render: (record) => <span className="font-mono text-xs text-[#172B45]">{record.id}</span>,
    },
    {
      key: 'entries',
      header: 'Entries',
      render: (record) => <span className="text-xs">{record.entries?.length ?? 0}</span>,
    },
    {
      key: 'attachments',
      header: 'Attachments',
      render: (record) => <span className="text-xs">{record.attachments?.length ?? 0}</span>,
    },
    {
      key: 'created',
      header: 'Created',
      render: (record) => <span className="text-xs">{formatDate(record.createdAt)}</span>,
    },
  ];

  return (
    <AppShell allowedRoles={['NURSE']}>
      <div className="space-y-5">
        {assignmentLoading && <LoadingState label="Loading assigned patients..." />}
        {!assignmentLoading && assignmentError && <ErrorState message={assignmentError} onRetry={() => {
          setAssignmentLoading(true);
          setAssignmentError('');
          void apiRequest<Array<{ patient: { id: string; user: { firstName: string; lastName: string } } }>>('/hospitals/me/nurse-assigned-patients')
            .then(setAssigned)
            .catch((caught: unknown) => setAssignmentError(caught instanceof Error ? caught.message : 'Failed to load assigned patients.'))
            .finally(() => setAssignmentLoading(false));
        }} />}
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Patient Records</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Read-only records require a known Patient UUID.</p>
        </div>

        {assigned.length > 0 && (
          <DashboardCard title="Assigned Patients" subtitle="Active nurse assignments">
            <div className="grid gap-2 md:grid-cols-2">
              {assigned.map((item) => (
                <button key={item.patient.id} type="button" onClick={() => loadLocation(item.patient.id)} className="mc-btn-secondary rounded-xl px-3 py-2 text-left text-xs">
                  {item.patient.user.firstName} {item.patient.user.lastName}
                </button>
              ))}
            </div>
            {location && <p className="mt-3 text-xs">Location: {location.name || location.code || 'Room'} / {location.label || 'Bed not placed'}</p>}
          </DashboardCard>
        )}

        <DashboardCard title="Record Vitals" subtitle="Only for an in-progress encounter">
          <form onSubmit={appendVitals} className="grid gap-3 md:grid-cols-4">
            <input required className="mc-input" placeholder="Medical Record UUID" value={recordId} onChange={(e) => setRecordId(e.target.value)} />
            <input className="mc-input" type="number" placeholder="Pulse bpm" value={vitals.pulseBpm} onChange={(e) => setVitals((p) => ({ ...p, pulseBpm: e.target.value }))} />
            <input className="mc-input" type="number" step="0.1" placeholder="Temperature C" value={vitals.temperatureC} onChange={(e) => setVitals((p) => ({ ...p, temperatureC: e.target.value }))} />
            <input className="mc-input" type="number" step="0.1" placeholder="SpO2 %" value={vitals.spo2Percent} onChange={(e) => setVitals((p) => ({ ...p, spo2Percent: e.target.value }))} />
            <button disabled={savingVitals} className="mc-btn-primary rounded-xl px-4 py-2 text-xs md:col-span-4" type="submit">{savingVitals ? 'Saving…' : 'Record Vitals'}</button>
          </form>
        </DashboardCard>

        <DashboardCard title="Medication Administration" subtitle="Individual prescription-item occurrence">
          <form onSubmit={createAdministration} className="grid gap-3 md:grid-cols-5">
            <input required className="mc-input" placeholder="Prescription UUID" value={medication.prescriptionId} onChange={(e) => setMedication((p) => ({ ...p, prescriptionId: e.target.value }))} />
            <input required className="mc-input" placeholder="Prescription Item UUID" value={medication.prescriptionItemId} onChange={(e) => setMedication((p) => ({ ...p, prescriptionItemId: e.target.value }))} />
            <input required className="mc-input" placeholder="Patient UUID" value={medication.patientId} onChange={(e) => setMedication((p) => ({ ...p, patientId: e.target.value }))} />
            <select className="mc-select" value={medication.status} onChange={(e) => setMedication((p) => ({ ...p, status: e.target.value }))}>
              <option value="GIVEN">GIVEN</option>
              <option value="NOT_GIVEN">NOT_GIVEN</option>
            </select>
            <input className="mc-input" placeholder="Reason (required if NOT_GIVEN)" value={medication.reason} onChange={(e) => setMedication((p) => ({ ...p, reason: e.target.value }))} />
            <button type="submit" className="mc-btn-primary rounded-xl px-4 py-2 text-xs md:col-span-5">Record Administration</button>
          </form>
        </DashboardCard>

        <DashboardCard title="Correct My Administration" subtitle="Immutable correction entry; original record is preserved">
          <form onSubmit={correctAdministration} className="grid gap-3 md:grid-cols-4">
            <input required className="mc-input" placeholder="Administration UUID" value={correction.administrationId} onChange={(e) => setCorrection((p) => ({ ...p, administrationId: e.target.value }))} />
            <select className="mc-select" value={correction.status} onChange={(e) => setCorrection((p) => ({ ...p, status: e.target.value }))}>
              <option value="GIVEN">GIVEN</option>
              <option value="NOT_GIVEN">NOT_GIVEN</option>
            </select>
            <input required className="mc-input" placeholder="Correction reason" value={correction.correctionReason} onChange={(e) => setCorrection((p) => ({ ...p, correctionReason: e.target.value }))} />
            <input className="mc-input" placeholder="NOT_GIVEN reason" value={correction.reason} onChange={(e) => setCorrection((p) => ({ ...p, reason: e.target.value }))} />
            <button type="submit" className="mc-btn-primary rounded-xl px-4 py-2 text-xs md:col-span-4">Create Correction</button>
          </form>
        </DashboardCard>

        <form
          className="flex max-w-xl items-start gap-2"
          onSubmit={(event) => { event.preventDefault(); setPage(1); void loadRecords(1); }}
        >
          <div className="relative flex-1">
            <input
              type="text"
              value={patientId}
              onChange={(event) => setPatientId(event.target.value)}
              placeholder="Enter known Patient UUID"
              className="mc-input w-full"
            />
          </div>
          <button type="submit" className="mc-btn mc-btn-primary h-10.5 px-4">View Records</button>
        </form>
        {validation && <p className="text-xs font-medium text-[#E9A23B]">{validation}</p>}

        {loading && <LoadingState label="Loading patient records..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadRecords(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Medical Records (${total})`}>
            <DataTable
              columns={columns}
              rows={records}
              rowKey={(p) => p.id}
              emptyTitle="No patient records found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadRecords(p); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
