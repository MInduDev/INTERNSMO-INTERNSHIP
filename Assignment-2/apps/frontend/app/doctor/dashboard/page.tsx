'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, FlaskConical, Pill, Users, Search, Clock, ArrowRight, ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatDateTime, fullName } from '@/lib/format';
import type { AppointmentItem, LabOrderItem } from '@/lib/types';

function dateKeyAt(value: string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return [part('year'), part('month'), part('day')].join('-');
}

interface FollowUpItem { id: string; followUpDate: string; followUpNote: string | null; followUpCompletedAt: string | null; patient: { id: string; user: { firstName: string; lastName: string } }; department: { id: string; name: string } }

const ALLOWED_ROLES = ['DOCTOR'] as const;

interface PrescriptionSummaryItem {
  id: string;
  status: string;
  signedAt?: string;
  createdAt: string;
  patient?: { user?: { firstName?: string; lastName?: string } };
  items?: Array<{ id: string; medicine?: { name: string }; dosageInstruction?: string }>;
}

interface PatientSearchResult {
  id: string;
  title: string;
  subtitle: string;
}

export default function DoctorDashboardPage() {
  const { user } = useAuth();
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [appointmentStatusCounts, setAppointmentStatusCounts] = useState<Array<{ status: string; count: number }>>([]);
  const [labOrders, setLabOrders] = useState<LabOrderItem[]>([]);
  const [prescriptions, setPrescriptions] = useState<PrescriptionSummaryItem[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([]);
  const [hospitalTimezone, setHospitalTimezone] = useState("UTC");
  const [followUpMonth, setFollowUpMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [followUpAppointmentId, setFollowUpAppointmentId] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpNote, setFollowUpNote] = useState("");
  const [followUpSaving, setFollowUpSaving] = useState(false);
  const [followUpError, setFollowUpError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PatientSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const now = new Date();

      const [apptRes, labRes, rxRes] = await Promise.all([
        apiRequest<{ items: AppointmentItem[]; total: number; timezone: string; appointmentsByStatus?: Array<{ status: string; count: number }> }>('/appointments/today'),
        apiRequest<{ items: LabOrderItem[]; total: number }>('/lab-orders?page=1&pageSize=5&status=RESULTS_UPLOADED'),
        apiRequest<{ items: PrescriptionSummaryItem[]; total: number }>('/prescriptions?page=1&pageSize=5'),
      ]);
      setAppointments(apptRes.items ?? []);
      setAppointmentStatusCounts(apptRes.appointmentsByStatus ?? []);
      const timezone = apptRes.timezone ?? 'UTC';
      setHospitalTimezone(timezone);
      const [year, month] = dateKeyAt(new Date(), timezone).split('-').map(Number);
      setFollowUpMonth(new Date(year, month - 1, 1));
      setLabOrders(labRes.items ?? []);
      setPrescriptions(rxRes.items ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }

  async function loadFollowUps(month = followUpMonth) {
    setFollowUpError('');
    const from = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const to = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    try {
      const result = await apiRequest<{ items: FollowUpItem[] }>(`/appointments/follow-ups?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&page=1&pageSize=100`);
      setFollowUps(result.items ?? []);
    } catch (err: unknown) {
      setFollowUpError(err instanceof Error ? err.message : 'Failed to load follow-up appointments.');
    }
  }

  useEffect(() => { void load(); }, []);
  useEffect(() => { void loadFollowUps(followUpMonth); }, [followUpMonth]);

  async function saveFollowUp(event: React.FormEvent) {
    event.preventDefault();
    if (!followUpAppointmentId || !followUpDate) return;
    setFollowUpSaving(true);
    try {
      await apiRequest(`/appointments/${followUpAppointmentId}/follow-up`, { method: 'PATCH', body: { followUpDate, followUpNote } });
      setFollowUpAppointmentId(''); setFollowUpDate(''); setFollowUpNote('');
      await loadFollowUps();
    } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Failed to save follow-up.'); }
    finally { setFollowUpSaving(false); }
  }

  async function completeFollowUp(id: string) {
    try {
      await apiRequest(`/appointments/${id}/follow-up/complete`, { method: 'PATCH' });
      await loadFollowUps();
    } catch (err: unknown) { setError(err instanceof Error ? err.message : 'Failed to complete follow-up.'); }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearchError('');
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const res = await apiRequest<{ items: PatientSearchResult[] }>(`/search?q=${encodeURIComponent(q)}&category=PATIENTS`);
      setSearchResults(res.items ?? []);
    } catch (err: unknown) {
      setSearchResults([]);
      setSearchError(err instanceof Error ? err.message : 'Patient search failed.');
    } finally {
      setIsSearching(false);
    }
  }

  // Chart data: Distribution of today's appointment statuses
  const statusChartData = appointmentStatusCounts.map((entry) => ({ status: entry.status.replaceAll('_', ' '), count: entry.count }));
  const pending = appointmentStatusCounts.find((entry) => entry.status === 'PENDING')?.count ?? 0;

  const apptColumns: TableColumn<AppointmentItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => (
        <span className="font-medium">{a.patient ? fullName(a.patient.user) : '—'}</span>
      ),
    },
    { key: 'time', header: 'Scheduled Time', render: (a) => <span className="text-xs">{formatDateTime(a.startAt)}</span> },
    { key: 'status', header: 'Status', render: (a) => <StatusBadge status={a.status} /> },
    {
      key: 'action',
      header: 'Action',
      render: (a) => (
        a.status === 'IN_PROGRESS' || a.status === 'CONFIRMED' ? (
          <Link href={`/doctor/encounters/${a.id}`} className="text-xs font-semibold text-[#1266B1] hover:underline">
            Open EMR →
          </Link>
        ) : (
          <span className="text-xs text-[#64748B]">View</span>
        )
      ),
    },
  ];

  const labColumns: TableColumn<LabOrderItem>[] = [
    { key: 'id', header: 'Order', render: (l) => <span className="font-mono text-xs text-[#64748B]">#{l.id.slice(0, 8)}</span> },
    { key: 'test', header: 'Test', render: (l) => <span>{l.tests?.map((t) => t.labTest?.name).join(', ') || 'Diagnostic Test'}</span> },
    { key: 'status', header: 'Status', render: (l) => <StatusBadge status={l.status} /> },
  ];

  const rxColumns: TableColumn<PrescriptionSummaryItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (p) => <span className="font-medium">{p.patient ? fullName(p.patient.user) : '—'}</span>,
    },
    {
      key: 'items',
      header: 'Medications',
      render: (p) => (
        <span className="text-xs text-[#64748B]">
          {p.items?.map((it) => it.medicine?.name).filter(Boolean).join(', ') || '—'}
        </span>
      ),
    },
    {
      key: 'date',
      header: 'Issued',
      render: (p) => <span className="text-xs text-[#64748B]">{formatDate(p.signedAt || p.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={ALLOWED_ROLES}>
      <div className="space-y-5">
        {/* Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Good day, Doctor</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Dr. {user?.firstName} {user?.lastName}</h1>
              <p className="mt-1 text-xs opacity-80">Here is your timeline and clinical dashboard for today.</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link href="/doctor/appointments" className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white">
                View Schedule
              </Link>
            </div>
          </div>
        </div>

        {/* Patient Quick Search & Lookup (DC-01) */}
        <div className="rounded-2xl border border-[#E1EAF3] bg-white p-4 shadow-sm">
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
              <input
                type="text"
                placeholder="Search patient by name or ID to open medical records..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-xl border border-[#E1EAF3] py-2 pl-9 pr-4 text-xs text-[#172B45] outline-none focus:border-[#1266B1]"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching}
              className="rounded-xl bg-[#1266B1] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1266B1]"
            >
              {isSearching ? 'Searching...' : 'Search Patient'}
            </button>
          </form>

          {searchError && <p role="alert" className="mt-2 text-xs font-medium text-red-700">{searchError}</p>}
          {searchResults.length > 0 && (
            <div className="mt-3 divide-y divide-[#f1f5f9] rounded-xl border border-[#E1EAF3] p-2">
              <p className="px-2 py-1 text-[11px] font-semibold text-[#64748b]">Search Results</p>
              {searchResults.map((p) => (
                <div key={p.id} className="flex items-center justify-between px-2 py-2 text-xs">
                  <div>
                    <span className="font-semibold text-[#172B45]">{p.title}</span>
                    <span className="ml-2 text-[#64748b]">{p.subtitle}</span>
                  </div>
                  <Link
                    href={`/doctor/patients/${p.id}`}
                    className="flex items-center gap-1 font-semibold text-[#1266B1] hover:underline"
                  >
                    View EMR <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>

        {loading && <LoadingState label="Loading your dashboard…" />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && !error && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Today's Appointments" value={appointments.length} icon={<Calendar className="h-5 w-5" />} tone="blue" />
              <StatCard label="Pending Review" value={pending} icon={<Users className="h-5 w-5" />} tone="amber" />
              <StatCard label="Lab Reports Pending" value={labOrders.length} icon={<FlaskConical className="h-5 w-5" />} tone="amber" />
              <StatCard label="Recent Prescriptions" value={prescriptions.length} icon={<Pill className="h-5 w-5" />} tone="green" />
            </div>

            {/* Graphical Chart: Today's Schedule Distribution (REP-001) */}
            <DashboardCard title="Today's Appointment Flow" subtitle="Status distribution for scheduled consultations">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E1EAF3" />
                    <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </DashboardCard>

            <DashboardCard title="Upcoming Follow-ups" subtitle="Mini calendar for your recommended patient follow-ups">
              {followUpError && <div className="mb-3"><ErrorState message={followUpError} onRetry={() => void loadFollowUps()} /></div>}
              <div className="flex items-center justify-between pb-3">
                <button aria-label="Previous month" className="rounded p-1" onClick={() => setFollowUpMonth(new Date(followUpMonth.getFullYear(), followUpMonth.getMonth() - 1, 1))}><ChevronLeft className="h-4 w-4" /></button>
                <strong>{followUpMonth.toLocaleDateString('en', { month: 'long', year: 'numeric' })}</strong>
                <button aria-label="Next month" className="rounded p-1" onClick={() => setFollowUpMonth(new Date(followUpMonth.getFullYear(), followUpMonth.getMonth() + 1, 1))}><ChevronRight className="h-4 w-4" /></button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <span key={`${day}-${index}`} className="py-1 font-semibold text-[#64748b]">{day}</span>)}
                {Array.from({ length: (new Date(Date.UTC(followUpMonth.getFullYear(), followUpMonth.getMonth(), 1)).getUTCDay() + 6) % 7 }, (_, i) => <span key={`blank-${i}`} />)}
                {Array.from({ length: new Date(followUpMonth.getFullYear(), followUpMonth.getMonth() + 1, 0).getDate() }, (_, i) => {
                  const day = i + 1;
                  const key = `${followUpMonth.getFullYear()}-${String(followUpMonth.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                  const due = followUps.filter((item) => dateKeyAt(item.followUpDate, hospitalTimezone) === key && !item.followUpCompletedAt);
                  return <span key={key} title={due.map((item) => fullName(item.patient.user)).join(', ')} className={`rounded-lg py-1 ${due.length ? 'bg-blue-100 font-bold text-blue-800' : 'text-[#64748B]'}`}>{day}{due.length > 0 && <small className="block">{due.length}</small>}</span>;
                })}
              </div>
              <form onSubmit={saveFollowUp} className="mt-4 grid gap-2 sm:grid-cols-3">
                <select required className="mc-input" value={followUpAppointmentId} onChange={(event) => setFollowUpAppointmentId(event.target.value)}><option value="">Choose today’s appointment</option>{appointments.map((item) => <option key={item.id} value={item.id} disabled={item.status !== 'IN_PROGRESS' && item.status !== 'COMPLETED'}>{fullName(item.patient.user)} · {item.status}</option>)}</select>
                <input required type="date" className="mc-input" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} />
                <button disabled={followUpSaving} className="mc-btn-primary rounded-xl px-3 py-2 text-xs">{followUpSaving ? 'Saving…' : 'Save follow-up'}</button>
                <input className="mc-input sm:col-span-3" maxLength={500} placeholder="Optional note" value={followUpNote} onChange={(event) => setFollowUpNote(event.target.value)} />
              </form>
              <div className="mt-3 divide-y divide-[#eef2f7]">
                {followUps.filter((item) => !item.followUpCompletedAt).map((item) => <div key={item.id} className="flex items-center justify-between gap-3 py-2 text-xs"><span><strong>{fullName(item.patient.user)}</strong> · {new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: hospitalTimezone }).format(new Date(item.followUpDate))}{item.followUpNote ? ` — ${item.followUpNote}` : ''}</span><div className="flex gap-2"><button className="text-blue-700" onClick={() => { setFollowUpAppointmentId(item.id); setFollowUpDate(dateKeyAt(item.followUpDate, hospitalTimezone)); setFollowUpNote(item.followUpNote ?? ''); }}>Edit</button><button aria-label="Complete follow-up" className="text-green-700" onClick={() => void completeFollowUp(item.id)}><Check className="h-4 w-4" /></button></div></div>)}
                {followUps.filter((item) => !item.followUpCompletedAt).length === 0 && <p className="py-2 text-xs text-[#64748b]">No upcoming follow-ups this month.</p>}                {followUps.some((item) => item.followUpCompletedAt) && <p className="mt-3 text-[11px] font-semibold uppercase text-[#64748b]">Completed</p>}
                {followUps.filter((item) => item.followUpCompletedAt).map((item) => <p key={`completed-${item.id}`} className="py-1 text-xs text-[#64748b]">{fullName(item.patient.user)} · {dateKeyAt(item.followUpDate, hospitalTimezone)} · Completed</p>)}
              </div>
            </DashboardCard>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Today's appointment timeline */}
              <div className="lg:col-span-2">
                <DashboardCard
                  title="Today's Appointments Timeline"
                  subtitle="Patients scheduled for consultation today"
                  action={<Link href="/doctor/appointments" className="text-xs font-semibold text-[#1266B1] hover:underline">View all →</Link>}
                >
                  <DataTable
                    columns={apptColumns}
                    rows={appointments}
                    rowKey={(a) => a.id}
                    emptyTitle="No appointments today"
                    emptyDescription="You have no appointments scheduled for today."
                  />
                </DashboardCard>
              </div>

              {/* Pending lab approvals */}
              <DashboardCard
                title="Pending Lab Approvals"
                action={<Link href="/doctor/lab-orders" className="text-xs font-semibold text-[#1266B1] hover:underline">View all →</Link>}
              >
                {labOrders.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#64748B]">No pending approvals.</p>
                ) : (
                  <DataTable columns={labColumns} rows={labOrders} rowKey={(l) => l.id} />
                )}
              </DashboardCard>
            </div>

            {/* Recent Prescriptions */}
            <DashboardCard
              title="Recent Signed Prescriptions"
              subtitle="Latest medications prescribed during clinical encounters"
              action={
                <Link href="/doctor/prescriptions" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  All Prescriptions →
                </Link>
              }
            >
              {prescriptions.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#64748B]">No recent prescriptions found.</p>
              ) : (
                <DataTable columns={rxColumns} rows={prescriptions} rowKey={(p) => p.id} />
              )}
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
