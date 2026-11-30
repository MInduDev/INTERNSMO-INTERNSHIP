'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, UserPlus, Receipt, Clock, CheckCircle } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem } from '@/lib/types';

export default function ReceptionistDashboardPage() {
  const { user, showToast } = useAuth();
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [todayStatusCounts, setTodayStatusCounts] = useState<Array<{ status: string; count: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [patientForm, setPatientForm] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [registeringPatient, setRegisteringPatient] = useState(false);
  const [searchingPatient, setSearchingPatient] = useState(false);
  const [patientSearch, setPatientSearch] = useState({ patientId: '', email: '' });
  const [searchResult, setSearchResult] = useState<{ id: string; name: string } | null>(null);
  async function registerPatient(event: React.FormEvent) {
    event.preventDefault();
    if (registeringPatient) return;
    if (!patientForm.firstName.trim() || !patientForm.lastName.trim() || !patientForm.email.trim()) {
      showToast('First name, last name and email are required.', 'error');
      return;
    }
    const phone = patientForm.phone.trim();
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) {
      showToast('Enter the phone number in international E.164 format, such as +919876543210.', 'error');
      return;
    }
    setRegisteringPatient(true);
    try {
      await apiRequest('/auth/receptionist/patients', {
        method: 'POST',
        body: {
          firstName: patientForm.firstName.trim(),
          lastName: patientForm.lastName.trim(),
          email: patientForm.email.trim(),
          ...(patientForm.phone.trim() ? { phone: patientForm.phone.trim() } : {}),
        },
      });
      showToast('Patient registered. A password setup and verification link was sent.');
      setPatientForm({ firstName: '', lastName: '', email: '', phone: '' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Patient registration failed.', 'error');
    } finally {
      setRegisteringPatient(false);
    }
  }

  async function searchPatient(event: React.FormEvent) {
    event.preventDefault();
    if (searchingPatient) return;
    const id = patientSearch.patientId.trim();
    const email = patientSearch.email.trim();
    if ((id && email) || (!id && !email)) {
      showToast('Provide exactly one exact Patient ID or email.', 'error');
      return;
    }
    setSearchingPatient(true);
    try {
      const query = id ? `patientId=${encodeURIComponent(id)}` : `email=${encodeURIComponent(email)}`;
      const result = await apiRequest<{ id: string; name: string }>(`/patients/search?${query}`);
      setSearchResult(result);
    } catch (err) {
      setSearchResult(null);
      showToast(err instanceof Error ? err.message : 'Patient not found.', 'error');
    } finally {
      setSearchingPatient(false);
    }
  }

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: AppointmentItem[]; total: number; appointmentsByStatus?: Array<{ status: string; count: number }> }>('/appointments/today');
      setAppointments(res.items ?? []);
      setTodayStatusCounts(res.appointmentsByStatus ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load front desk queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const statusTotal = (status: string) => todayStatusCounts.find((entry) => entry.status === status)?.count ?? 0;
  const pending = statusTotal('PENDING');
  const confirmed = statusTotal('CONFIRMED');
  const inEncounter = statusTotal('IN_PROGRESS');
  const todayChart = todayStatusCounts.map((entry) => ({ status: entry.status.replaceAll('_', ' '), count: entry.count }));

  const columns: TableColumn<AppointmentItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => <span className="font-medium text-[#172B45]">{a.patient ? fullName(a.patient.user) : '—'}</span>,
    },
    {
      key: 'doctor',
      header: 'Assigned Doctor',
      render: (a) => <span>Dr. {a.doctor ? fullName(a.doctor.user) : '—'}</span>,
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
      key: 'action',
      header: 'Action',
      render: (a) => (
        <Link href="/receptionist/appointments" className="text-xs font-semibold text-[#1266B1] hover:underline">
          Manage →
        </Link>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['RECEPTIONIST']}>
      <div className="space-y-5">
        {/* Welcome Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Front Desk &amp; Registration,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Welcome, {user?.firstName}!</h1>
              <p className="mt-1 text-xs opacity-80">Hospital Front Desk &amp; Patient Check-in Station</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/receptionist/book-appointment"
                className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
              >
                + Book Appointment
              </Link>
              <Link
                href="/receptionist/invoices"
                className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30"
              >
                Invoices &amp; Billing
              </Link>
            </div>
          </div>
        </div>

        {loading && <LoadingState label="Loading front desk queue..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && (
          <>
            <DashboardCard title="Today’s Appointments by Status" subtitle="Full hospital-local daily totals">
              <div className="h-48 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={todayChart}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="status" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#1266B1" /></BarChart></ResponsiveContainer></div>
            </DashboardCard>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Today's Check-ins" value={appointments.length} icon={<Calendar className="h-5 w-5" />} tone="blue" />
              <StatCard label="Awaiting Confirmation" value={pending} icon={<Clock className="h-5 w-5" />} tone="amber" />
              <StatCard label="Confirmed &amp; Ready" value={confirmed} icon={<CheckCircle className="h-5 w-5" />} tone="green" />
              <StatCard label="In Encounter" value={inEncounter} icon={<Receipt className="h-5 w-5" />} tone="navy" />
            </div>

            <DashboardCard title="Patient Registration & Exact Search" subtitle="Name and email registration; exact ID or email lookup only">
              <form onSubmit={registerPatient} className="grid gap-3 md:grid-cols-5">
                <input required className="mc-input" placeholder="First name" value={patientForm.firstName} onChange={(e) => setPatientForm((p) => ({ ...p, firstName: e.target.value }))} />
                <input required className="mc-input" placeholder="Last name" value={patientForm.lastName} onChange={(e) => setPatientForm((p) => ({ ...p, lastName: e.target.value }))} />
                <input required type="email" className="mc-input" placeholder="Email" value={patientForm.email} onChange={(e) => setPatientForm((p) => ({ ...p, email: e.target.value }))} />
                <input type="tel" inputMode="tel" autoComplete="tel" className="mc-input" placeholder="Phone (optional, +919876543210)" value={patientForm.phone} onChange={(e) => setPatientForm((p) => ({ ...p, phone: e.target.value }))} />
                <button type="submit" disabled={registeringPatient} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50">{registeringPatient ? 'Registering…' : 'Register & Send Setup Link'}</button>
              </form>
              <form onSubmit={searchPatient} className="mt-4 grid gap-3 md:grid-cols-3">
                <input className="mc-input" placeholder="Exact Patient UUID" value={patientSearch.patientId} onChange={(e) => setPatientSearch((p) => ({ ...p, patientId: e.target.value, email: '' }))} />
                <input type="email" className="mc-input" placeholder="Exact email" value={patientSearch.email} onChange={(e) => setPatientSearch((p) => ({ ...p, email: e.target.value, patientId: '' }))} />
                <button type="submit" disabled={searchingPatient} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50">{searchingPatient ? 'Searching…' : 'Exact Search'}</button>
              </form>
              {searchResult && <p className="mt-3 text-xs font-medium">Result: {searchResult.name} · {searchResult.id}</p>}
            </DashboardCard>

            <DashboardCard
              title="Today's Front Desk Queue"
              subtitle="Scheduled check-ins and appointments"
              action={
                <Link href="/receptionist/appointments" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  View all →
                </Link>
              }
            >
              <DataTable
                columns={columns}
                rows={appointments}
                rowKey={(a) => a.id}
                emptyTitle="No check-ins today"
                emptyDescription="Appointments scheduled for today will appear here."
              />
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
