'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, FileText, Pill, FlaskConical, Receipt } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem } from '@/lib/types';

export default function PatientDashboardPage() {
  const { user } = useAuth();
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [appointmentSummary, setAppointmentSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setError('');
      try {
        const [res, summary] = await Promise.all([
          apiRequest<{ items: AppointmentItem[] }>('/appointments?page=1&pageSize=5'),
          apiRequest<Record<string, number>>('/appointments/dashboard-summary'),
        ]);
        setAppointments(res.items ?? []);
        setAppointmentSummary(summary);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load appointments.');
      } finally {
        setLoading(false);
      }
    }
    void loadData();
  }, []);

  const appointmentChart = Object.entries(appointmentSummary).map(([status, count]) => ({ status: status.replaceAll('_', ' '), count }));

  const columns: TableColumn<AppointmentItem>[] = [
    {
      key: 'doctor',
      header: 'Doctor',
      render: (a) => <span className="font-medium text-[#172B45]">Dr. {a.doctor ? fullName(a.doctor.user) : '—'}</span>,
    },
    {
      key: 'dept',
      header: 'Specialty',
      render: (a) => <span className="text-xs">{a.department?.name ?? '—'}</span>,
    },
    {
      key: 'time',
      header: 'Appointment Time',
      render: (a) => <span className="text-xs">{formatDateTime(a.startAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <StatusBadge status={a.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        {/* Welcome Banner */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Hello,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Welcome back, {user?.firstName}!</h1>
              <p className="mt-1 text-xs opacity-80">MedCore Patient Health Portal</p>
            </div>
            <Link
              href="/portal/book-appointment"
              className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
            >
              + Book New Visit
            </Link>
          </div>
        </div>

        {/* Quick Access Icons */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link href="/portal/appointments" className="mc-card flex flex-col items-center p-4 text-center hover:bg-[#F1F6FC]">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF3FC] text-[#1266B1]">
              <Calendar className="h-5 w-5" />
            </div>
            <span className="mt-2 text-xs font-semibold text-[#172B45]">My Appointments</span>
          </Link>
          <Link href="/portal/medical-records" className="mc-card flex flex-col items-center p-4 text-center hover:bg-[#F1F6FC]">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E7F6EF] text-[#20A36B]">
              <FileText className="h-5 w-5" />
            </div>
            <span className="mt-2 text-xs font-semibold text-[#172B45]">Medical Records</span>
          </Link>
          <Link href="/portal/prescriptions" className="mc-card flex flex-col items-center p-4 text-center hover:bg-[#F1F6FC]">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FFF4E2] text-[#E9A23B]">
              <Pill className="h-5 w-5" />
            </div>
            <span className="mt-2 text-xs font-semibold text-[#172B45]">Prescriptions</span>
          </Link>
          <Link href="/portal/laboratory" className="mc-card flex flex-col items-center p-4 text-center hover:bg-[#F1F6FC]">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF3FC] text-[#1266B1]">
              <FlaskConical className="h-5 w-5" />
            </div>
            <span className="mt-2 text-xs font-semibold text-[#172B45]">Lab Results</span>
          </Link>
        </div>

        {loading && <LoadingState label="Loading patient portal..." />}
        {!loading && error && <ErrorState message={error} />}

        {!loading && !error && (
          <>
          <DashboardCard title="My Appointments by Status" subtitle="All appointments belonging to your own patient profile">
            <div className="h-48 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={appointmentChart}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="status" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#1266B1" /></BarChart></ResponsiveContainer></div>
          </DashboardCard>
          <DashboardCard
            title="Upcoming &amp; Recent Visits"
            action={
              <Link href="/portal/appointments" className="text-xs font-semibold text-[#1266B1] hover:underline">
                View all →
              </Link>
            }
          >
            <DataTable
              columns={columns}
              rows={appointments}
              rowKey={(a) => a.id}
              emptyTitle="No appointments scheduled"
              emptyDescription="Schedule a consultation with a specialist whenever you need care."
            />
          </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
