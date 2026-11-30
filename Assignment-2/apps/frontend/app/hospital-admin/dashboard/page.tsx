'use client';

import React, { useEffect, useState } from 'react';
import { Activity, BedDouble, Users, AlertTriangle, Clock } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState, StatCard } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';

const ALLOWED_ROLES = ['HOSPITAL_ADMIN'] as const;

interface ActivityLogItem {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  occurredAt: string;
  description: string;
}

interface DashboardData {
  appointmentsToday?: number;
  occupiedBedPercent?: number;
  activeDoctors?: number;
  totalBeds?: number;
  occupiedBeds?: number;
  lowStockItems?: Array<{ name: string; batchCount: number }>;
  recentActivity?: ActivityLogItem[];
  appointmentsByStatus?: Array<{ id: string; status: string; count: number }>;
  patientsToday?: number;
  collectionsToday?: Record<string, string>;
}

interface DeptOccupancy {
  id?: string;
  name: string;
  totalBeds: number;
  occupiedBeds: number;
  occupancy: number;
}

interface DashboardAnalytics {
  currentSnapshot?: {
    activeDoctors?: number;
    totalBeds?: number;
    occupiedBeds?: number;
    bedOccupancyRate?: number;
    departmentOccupancy?: Array<{ id: string; name: string; totalBeds: number; occupiedBeds: number; occupancyRate: number }>;
  };
  today?: { appointments?: number; patientsRegistered?: number; grossSuccessfulCollectionsByCurrency?: Record<string, string> };
  recentActivity?: ActivityLogItem[];
  period?: { appointmentsByDay?: Array<{ date: string; count: number }> };
}

export default function HospitalAdminDashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [depts, setDepts] = useState<DeptOccupancy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [analytics, lowStock, departmentList] = await Promise.all([
        apiRequest<DashboardAnalytics>('/analytics/hospital/dashboard'),
        apiRequest<Array<{ id: string; name: string; available: number; reorderLevel: number }>>('/pharmacy/low-stock'),
        apiRequest<{ items: Array<{ id: string; name: string }> }>('/hospitals/me/departments?page=1&pageSize=500'),
      ]);
      {
        const snap = analytics?.currentSnapshot;
        const period = analytics?.period;

        const backendDeptOcc: DeptOccupancy[] = Array.isArray(snap?.departmentOccupancy)
          ? snap.departmentOccupancy.map((d) => ({
              id: d.id,
              name: d.name,
              totalBeds: d.totalBeds ?? 0,
              occupiedBeds: d.occupiedBeds ?? 0,
              occupancy: d.occupancyRate ?? (d.totalBeds > 0 ? Math.round((d.occupiedBeds / d.totalBeds) * 100) : 0),
            }))
          : [];

        if (backendDeptOcc.length > 0) {
          setDepts(backendDeptOcc);
        } else if (Array.isArray(departmentList.items)) {
          setDepts(departmentList.items.map((d) => ({ name: d.name, totalBeds: 0, occupiedBeds: 0, occupancy: 0 })));
        }

        setData({
          activeDoctors: snap?.activeDoctors ?? 0,
          occupiedBedPercent: snap?.bedOccupancyRate ?? (snap && (snap.totalBeds ?? 0) > 0 ? Math.round(((snap.occupiedBeds ?? 0) / (snap.totalBeds ?? 1)) * 100) : undefined),
          totalBeds: snap?.totalBeds ?? 0,
          occupiedBeds: snap?.occupiedBeds ?? 0,
          appointmentsToday: analytics?.today?.appointments ?? 0,
          patientsToday: analytics?.today?.patientsRegistered ?? 0,
          collectionsToday: analytics?.today?.grossSuccessfulCollectionsByCurrency ?? {},
          recentActivity: Array.isArray(analytics?.recentActivity) ? analytics.recentActivity : [],
          appointmentsByStatus: period?.appointmentsByDay?.map((d) => ({ id: d.date, status: d.date, count: d.count })) ?? [],
        });
      }

      if (Array.isArray(lowStock)) {
        setData((prev) => ({
          ...prev,
          lowStockItems: lowStock.map((medicine) => ({ name: medicine.name, batchCount: medicine.available })),
        }));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const chartAppointmentData = (data?.appointmentsByStatus ?? []).map((a) => ({
    status: a.status.replace('_', ' '),
    count: a.count,
  }));

  return (
    <AppShell allowedRoles={ALLOWED_ROLES}>
      <div className="space-y-5">
        {/* Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Good day,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Welcome back, {user?.firstName}!</h1>
              <p className="mt-1 text-xs opacity-80">Here is your live hospital operational &amp; analytics overview.</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link href="/hospital-admin/staff" className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white">
                + Add Staff
              </Link>
              <Link href="/hospital-admin/departments" className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30">
                Departments
              </Link>
            </div>
          </div>
        </div>

        {loading && <LoadingState label="Loading dashboard…" />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && !error && (
          <>
            {/* Stats */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Patients Registered Today" value={data?.patientsToday ?? '—'} icon={<Users className="h-5 w-5" />} tone="blue" />
              <StatCard label="Appointments Today" value={data?.appointmentsToday ?? '—'} icon={<Activity className="h-5 w-5" />} tone="green" />
              
              <StatCard
                label="Bed Occupancy"
                value={data?.totalBeds ? `${data.occupiedBeds ?? 0}/${data.totalBeds} (${data?.occupiedBedPercent ?? 0}%)` : data?.occupiedBedPercent !== undefined ? `${data.occupiedBedPercent}%` : '—'}
                icon={<BedDouble className="h-5 w-5" />}
                tone="amber"
                hint={data?.totalBeds ? `${data.totalBeds - (data.occupiedBeds ?? 0)} beds available` : undefined}
              />
              <StatCard label="Active Doctors" value={data?.activeDoctors ?? '—'} icon={<Users className="h-5 w-5" />} tone="navy" />
            </div>

            <DashboardCard title="Successful Collections Today" subtitle="Hospital-local date; amounts are kept separate by currency">
              <div className="flex flex-wrap gap-3">{Object.entries(data?.collectionsToday ?? {}).map(([currency, amount]) => <div key={currency} className="rounded-xl bg-[#F1F6FC] px-4 py-3"><div className="text-xs text-[#64748b]">{currency}</div><div className="font-bold">{Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div></div>)}{Object.keys(data?.collectionsToday ?? {}).length === 0 && <p className="text-xs text-[#64748b]">No successful collections today.</p>}</div>
            </DashboardCard>

            {/* Recharts Graphical Operational Charts (HA-04 & REP-001) */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <DashboardCard title="Department Occupancy Heat Map" subtitle="Current occupied bed share by department">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {depts.map((dept) => <div key={dept.id ?? dept.name} title={`${dept.occupiedBeds} occupied of ${dept.totalBeds} beds`} className="rounded-xl p-4" style={{ backgroundColor: `hsl(${Math.max(0, 120 - dept.occupancy * 1.2)} 72% 88%)` }}><div className="text-sm font-semibold text-[#172B45]">{dept.name}</div><div className="mt-1 text-xs text-[#64748B]">{dept.occupancy}% · {dept.occupiedBeds}/{dept.totalBeds} beds</div></div>)}
                  {depts.length === 0 && <p className="text-xs text-[#64748B]">No department bed data available.</p>}
                </div>
              </DashboardCard>

              <DashboardCard title="Appointment Volume" subtitle="Scheduled appointments per hospital-local day over the last seven days">
                <div className="h-52 w-full">
                  {chartAppointmentData.length === 0 ? (
                    <p className="flex h-full items-center justify-center text-xs text-[#64748B]">No appointment records in this period.</p>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartAppointmentData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E1EAF3" />
                        <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                        <Bar dataKey="count" fill="#20A36B" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </DashboardCard>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Genuine Hospital Activity Feed (ROLE-002) */}
              <DashboardCard title="Recent Hospital Activity Feed" subtitle="Audited administrative and clinical system events">
                {!data?.recentActivity || data.recentActivity.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#64748B]">No recent activity logged for this hospital.</p>
                ) : (
                  <div className="divide-y divide-[#E1EAF3]">
                    {data.recentActivity.map((act) => (
                      <div key={act.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <div className="flex items-center gap-2">
                          <Clock className="h-3.5 w-3.5 shrink-0 text-[#1266B1]" />
                          <span className="font-medium text-[#172B45]">{act.description}</span>
                        </div>
                        <span className="shrink-0 text-[11px] text-[#64748b]">
                          {formatDateTime(act.occurredAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </DashboardCard>

              {/* Low stock alerts */}
              <DashboardCard
                title="Pharmacy Low Stock Alerts"
                subtitle="Medications below minimum reorder threshold"
              >
                {!data?.lowStockItems || data.lowStockItems.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#64748B]">No low stock items. All medicines are well stocked.</p>
                ) : (
                  <div className="divide-y divide-[#E1EAF3]">
                    {data.lowStockItems.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-2 py-2.5">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-[#E9A23B]" />
                          <span className="text-sm font-medium text-[#172B45]">{item.name}</span>
                        </div>
                        <span className="rounded-full bg-[#FFF4E2] px-2.5 py-0.5 text-[11px] font-semibold text-[#E9A23B]">
                          Low Stock ({item.batchCount} left)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </DashboardCard>
            </div>

            {/* Quick links */}
            <DashboardCard title="Quick Administrative Actions">
              <div className="flex flex-wrap gap-3">
                {[
                  { label: 'Manage Departments', href: '/hospital-admin/departments' },
                  { label: 'Staff Directory', href: '/hospital-admin/staff' },
                  { label: 'Doctor Profiles', href: '/hospital-admin/doctors' },
                  { label: 'Rooms & Beds', href: '/hospital-admin/rooms-beds' },
                  { label: 'Billing & Fees', href: '/hospital-admin/billing' },
                ].map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="rounded-xl border border-[#E1EAF3] bg-white px-4 py-2 text-xs font-semibold text-[#172B45] hover:bg-[#F1F6FC] hover:border-[#1266B1] transition-colors"
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
