'use client';

import React, { useEffect, useState } from 'react';
import { Users, AlertCircle, Clock, HeartPulse } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState, StatCard } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
export default function NurseDashboardPage() {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [assignedPatients, setAssignedPatients] = useState(0);
  const [assignments, setAssignments] = useState<Array<{ startedAt: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [notificationRes, assignmentRes] = await Promise.all([
        apiRequest<{ unreadCount: number }>('/notifications/me/unread-count'),
        apiRequest<unknown[]>('/hospitals/me/nurse-assigned-patients'),
      ]);
      setUnreadCount(notificationRes.unreadCount ?? 0);
      const rows = Array.isArray(assignmentRes) ? assignmentRes as Array<{ startedAt: string }> : [];
      setAssignments(rows);
      setAssignedPatients(rows.length);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to load nurse dashboard data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user?.hospitalId) void loadData();
  }, [user?.hospitalId]);

  const activityByDate = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return { date: key.slice(5), assignments: assignments.filter((assignment) => {
      const started = new Date(assignment.startedAt);
      return `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}` === key;
    }).length };
  });

  return (
    <AppShell allowedRoles={['NURSE']}>
      <div className="space-y-5">
        {/* Welcome Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Good day,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Nurse {user?.firstName} {user?.lastName}</h1>
              <p className="mt-1 text-xs opacity-80">MedCore Inpatient Nursing &amp; Ward Care Station</p>
            </div>
            <Link
              href="/nurse/records"
              className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
            >
              View Inpatient Records
            </Link>
          </div>
        </div>

        {loading && <LoadingState label="Loading nursing station..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Unread Notifications" value={unreadCount} icon={<AlertCircle className="h-5 w-5" />} tone="blue" />
              <StatCard label="Assigned Patients" value={assignedPatients} icon={<HeartPulse className="h-5 w-5" />} tone="green" />
              <StatCard label="Vitals Workflow" value="Encounter-linked" icon={<Clock className="h-5 w-5" />} tone="navy" valueClassName="whitespace-normal text-lg font-bold leading-tight tracking-tight text-[#172B45] sm:text-xl" />
              <StatCard label="Medication Workflow" value="Prescription-linked" icon={<Users className="h-5 w-5" />} tone="blue" valueClassName="whitespace-normal text-lg font-bold leading-tight tracking-tight text-[#172B45] sm:text-xl" />
            </div>

            <DashboardCard title="Active Nursing Workflows" subtitle="Approved assignment-based access">
              <div className="py-4 text-center text-xs text-[#64748B]">
                Open assigned patient records and locations, record encounter-linked vitals, and use prescription-linked medication administration.
              </div>
            </DashboardCard>
            <DashboardCard title="New Patient Assignments" subtitle="Your active nurse assignments started on each of the last seven local dates">
              <div className="h-48 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={activityByDate}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="assignments" fill="#1266B1" /></BarChart></ResponsiveContainer></div>
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
