'use client';

import React, { useEffect, useState, use } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, User, Calendar, FileText, Pill, FlaskConical, Clock } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatDate, fullName, getInitials } from '@/lib/format';
import type { MedicalRecordItem } from '@/lib/types';

interface PatientDetailParams {
  id: string;
}

interface PatientDetail {
  id: string;
  user: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
  };
  dateOfBirth: string | null;
  sexForReferenceRange: string | null;
  createdAt: string;
}

export default function DoctorPatientDetailPage({ params }: { params: Promise<PatientDetailParams> }) {
  const resolvedParams = use(params);
  const patientId = resolvedParams.id;
  const router = useRouter();

  const [patient, setPatient] = useState<PatientDetail | null>(null);
  const [records, setRecords] = useState<MedicalRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadPatient() {
      setLoading(true);
      setError('');
      try {
        const [patRes, recRes] = await Promise.all([
          apiRequest<PatientDetail>(`/patients/clinical/${patientId}`),
          apiRequest<{ items: MedicalRecordItem[] }>(`/medical-records/${patientId}`),
        ]);
        setPatient(patRes);
        setRecords(recRes.items ?? []);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load patient records.');
      } finally {
        setLoading(false);
      }
    }
    void loadPatient();
  }, [patientId]);

  if (loading) {
    return (
      <AppShell allowedRoles={['DOCTOR']}>
        <LoadingState label="Loading patient profile..." />
      </AppShell>
    );
  }

  if (error || !patient) {
    return (
      <AppShell allowedRoles={['DOCTOR']}>
        <div className="space-y-4">
          <button onClick={() => router.back()} className="flex items-center gap-1.5 text-xs font-semibold text-[#1266B1] hover:underline">
            <ArrowLeft className="h-4 w-4" /> Back to patients
          </button>
          <ErrorState message={error || 'Patient profile not found.'} />
        </div>
      </AppShell>
    );
  }

  const columns: TableColumn<MedicalRecordItem>[] = [
    {
      key: 'date',
      header: 'Encounter Date',
      render: (r) => <span className="font-medium text-[#172B45]">{formatDate(r.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.appointmentStatus} />,
    },
    {
      key: 'entries',
      header: 'Entries Recorded',
      render: (r) => <span className="text-xs text-[#64748B]">{r.entries?.length ?? 0} notes/vitals</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <button
          onClick={() => router.push(`/doctor/encounters/${r.appointmentId}`)}
          className="text-xs font-semibold text-[#1266B1] hover:underline"
        >
          View Encounter →
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['DOCTOR']}>
      <div className="space-y-5">
        <button
          onClick={() => router.push('/doctor/patients')}
          className="flex items-center gap-1.5 text-xs font-semibold text-[#1266B1] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to patient list
        </button>

        {/* Profile Card */}
        <div className="mc-card p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-xl font-bold text-white shadow-md">
              {getInitials(patient.user.firstName, patient.user.lastName)}
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-bold tracking-tight text-[#172B45]">{fullName(patient.user)}</h1>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#64748B]">
                <span>Email: <strong className="text-[#172B45]">{patient.user.email}</strong></span>
                {patient.user.phone && <span>Phone: <strong className="text-[#172B45]">{patient.user.phone}</strong></span>}
                {patient.dateOfBirth && <span>DOB: <strong className="text-[#172B45]">{formatDate(patient.dateOfBirth)}</strong></span>}
                {patient.sexForReferenceRange && <span>Gender: <strong className="text-[#172B45]">{patient.sexForReferenceRange}</strong></span>}
              </div>
            </div>
          </div>
        </div>

        {/* Encounter History */}
        <DashboardCard title={`Encounter History (${records.length})`} subtitle="Past visits, notes, and prescriptions">
          <DataTable
            columns={columns}
            rows={records}
            rowKey={(r) => r.id}
            emptyTitle="No past encounters"
            emptyDescription="No clinical visits have been recorded for this patient yet."
          />
        </DashboardCard>
      </div>
    </AppShell>
  );
}
