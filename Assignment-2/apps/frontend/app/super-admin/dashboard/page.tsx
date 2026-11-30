'use client';

import React, { useEffect, useState } from 'react';
import { Building2, Users, TrendingUp, Activity, DollarSign, Receipt, CreditCard } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatCurrency } from '@/lib/format';

interface Hospital {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
}

interface PlatformSummary {
  customerHospitals: number;
  activeHospitals: number;
  totalUsers: number;
  activeUsers: number;
  patients: number;
  totalInvoices?: number;
  globalCollections?: Record<string, string>;
  subscriptionPlans?: Record<string, number> | null;
  crossHospitalTrendsUtc?: Array<{ date: string; appointments: number; patients: number }>;
}

export default function SuperAdminDashboardPage() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<PlatformSummary | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [hospitalListRes, platformSummary] = await Promise.all([
        apiRequest<{ items: Hospital[]; total: number } | Hospital[]>('/hospitals?page=1&pageSize=5'),
        apiRequest<PlatformSummary>('/hospitals/platform-summary'),
      ]);
      const list: Hospital[] = Array.isArray(hospitalListRes) ? hospitalListRes : hospitalListRes.items ?? [];
      setHospitals(list.slice(0, 5));
      setSummary(platformSummary);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  // Format subscription tier distribution for graphical Recharts (SA-03 & REP-001)
  const subscriptionChartData = [
    { plan: 'Starter', count: summary?.subscriptionPlans?.STARTER ?? 0, fill: '#1266B1' },
    { plan: 'Professional', count: summary?.subscriptionPlans?.PROFESSIONAL ?? 0, fill: '#20A36B' },
    { plan: 'Enterprise', count: summary?.subscriptionPlans?.ENTERPRISE ?? 0, fill: '#3185D5' },
  ];

  const columns: TableColumn<Hospital>[] = [
    {
      key: 'name',
      header: 'Hospital',
      render: (h) => (
        <Link href={`/super-admin/hospitals`} className="font-medium text-[#1266B1] hover:underline">
          {h.name}
        </Link>
      ),
    },
    { key: 'slug', header: 'Slug', render: (h) => <span className="text-xs font-mono text-[#64748B]">{h.slug}</span> },
    { key: 'created', header: 'Onboarded', render: (h) => <span className="text-xs">{formatDate(h.createdAt)}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (h) => <StatusBadge status={h.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: () => (
        <Link href="/super-admin/hospitals" className="text-xs font-semibold text-[#1266B1] hover:underline">
          View →
        </Link>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['SUPER_ADMIN']}>
      <div className="space-y-5">
        {/* Welcome hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Good day,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Welcome back, {user?.firstName}!</h1>
              <p className="mt-1 text-xs opacity-80">Here is what is happening across the platform.</p>
            </div>
            <Link href="/super-admin/hospitals/onboard" className="shrink-0 rounded-xl bg-white/20 px-5 py-2.5 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30">
              + Onboard Hospital
            </Link>
          </div>
          <div className="pointer-events-none absolute right-6 top-1/2 -translate-y-1/2 text-[160px] font-black opacity-10 select-none">✚</div>
        </div>

        {loading && <LoadingState label="Loading dashboard…" />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && !error && (
          <>
            {/* Stats */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total Hospitals" value={summary?.customerHospitals ?? hospitals.length} icon={<Building2 className="h-5 w-5" />} tone="blue" />
              <StatCard label="Active Hospitals" value={summary?.activeHospitals ?? hospitals.filter((h) => h.isActive).length} icon={<Activity className="h-5 w-5" />} tone="green" />
              <StatCard label="Total Users" value={summary?.totalUsers ?? '—'} hint={summary ? `${summary.activeUsers} active` : undefined} icon={<Users className="h-5 w-5" />} tone="navy" />
              <StatCard label="Total Invoices" value={summary?.totalInvoices ?? '—'} icon={<Receipt className="h-5 w-5" />} tone="green" />
            </div>

            <DashboardCard title="Successful Collections by Currency" subtitle="Currency amounts are shown separately"><div className="flex flex-wrap gap-3">{Object.entries(summary?.globalCollections ?? {}).map(([currency, amount]) => <div key={currency} className="rounded-xl bg-[#F1F6FC] px-4 py-3"><div className="text-xs text-[#64748b]">{currency}</div><div className="font-bold">{formatCurrency(amount, currency)}</div></div>)}</div></DashboardCard>

            {/* Graphical Chart: Subscription Distribution (SA-03 & REP-001) */}
            {summary?.subscriptionPlans && <DashboardCard title="Customer Hospital Subscription Tiers" subtitle="Distribution shown only when Redis subscription data is complete">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={subscriptionChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E1EAF3" />
                    <XAxis dataKey="plan" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </DashboardCard>}

            <DashboardCard title="Cross-hospital activity (UTC)" subtitle="Appointments and new patient registrations by UTC day, last seven days"><div className="h-52 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={summary?.crossHospitalTrendsUtc ?? []}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="appointments" fill="#1266B1" /><Bar dataKey="patients" fill="#20A36B" /></BarChart></ResponsiveContainer></div></DashboardCard>

            {/* Recent hospitals table */}
            <DashboardCard
              title="Recent Hospitals"
              subtitle="Hospitals recently onboarded to the platform"
              action={
                <Link href="/super-admin/hospitals" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  View all →
                </Link>
              }
            >
              <DataTable
                columns={columns}
                rows={hospitals}
                rowKey={(h) => h.id}
                emptyTitle="No hospitals yet"
                emptyDescription="Start by onboarding your first hospital."
              />
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
