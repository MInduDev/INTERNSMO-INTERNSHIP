'use client';

import React, { useEffect, useState } from 'react';
import { FlaskConical, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { LabOrderItem } from '@/lib/types';

export default function LabTechnicianDashboardPage() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<LabOrderItem[]>([]);
  const [queueSummary, setQueueSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [res, summary] = await Promise.all([
        apiRequest<{ items: LabOrderItem[]; total: number }>('/lab-orders?page=1&pageSize=10'),
        apiRequest<Record<string, number>>('/lab-orders/dashboard-summary'),
      ]);
      setOrders(res.items ?? []);
      setQueueSummary(summary);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load laboratory queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const pendingSamples = queueSummary.ORDERED ?? 0;
  const inProcessing = (queueSummary.SAMPLE_COLLECTED ?? 0) + (queueSummary.PROCESSING ?? 0);
  const readyForApproval = queueSummary.RESULTS_UPLOADED ?? 0;
  const approvedToday = queueSummary.APPROVED ?? 0;
  const queueChart = ['ORDERED', 'SAMPLE_COLLECTED', 'PROCESSING', 'RESULTS_UPLOADED', 'APPROVED', 'CANCELLED'].map((status) => ({ status: status.replaceAll('_', ' '), count: queueSummary[status] ?? 0 }));

  const columns: TableColumn<LabOrderItem>[] = [
    {
      key: 'id',
      header: 'Order #',
      render: (o) => <span className="font-mono text-xs font-semibold text-[#172B45]">#{o.id.slice(0, 8)}</span>,
    },
    {
      key: 'tests',
      header: 'Assigned Tests',
      render: (o) => <span className="text-xs">{o.tests.map((t) => t.labTest.name).join(', ') || '—'}</span>,
    },
    {
      key: 'date',
      header: 'Date Ordered',
      render: (o) => <span className="text-xs">{formatDate(o.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Stage',
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (o) => (
        <Link href={`/lab-technician/orders`} className="text-xs font-semibold text-[#1266B1] hover:underline">
          Workspace →
        </Link>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['LAB_TECHNICIAN']}>
      <div className="space-y-5">
        {/* Header Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Laboratory Diagnostics Station,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Technician {user?.firstName} {user?.lastName}</h1>
              <p className="mt-1 text-xs opacity-80">Pathology, Diagnostics &amp; Specimen Processing</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/lab-technician/orders"
                className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
              >
                Worklist Queue
              </Link>
              <Link
                href="/lab-technician/catalogue"
                className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30"
              >
                Test Catalogue
              </Link>
            </div>
          </div>
        </div>

        {loading && <LoadingState label="Loading lab worklist..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Awaiting Sample" value={pendingSamples} icon={<Clock className="h-5 w-5" />} tone="amber" />
              <StatCard label="In Processing" value={inProcessing} icon={<FlaskConical className="h-5 w-5" />} tone="blue" />
              <StatCard label="Awaiting Approval" value={readyForApproval} icon={<AlertTriangle className="h-5 w-5" />} tone="navy" />
              <StatCard label="Approved Reports" value={approvedToday} icon={<CheckCircle2 className="h-5 w-5" />} tone="green" />
            </div>

            <DashboardCard title="Laboratory Queue by Workflow Stage" subtitle="Complete hospital work queue, not only the latest orders page">
              <div className="h-48 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={queueChart}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="status" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#1266B1" /></BarChart></ResponsiveContainer></div>
            </DashboardCard>

            <DashboardCard
              title="Recent Laboratory Orders"
              subtitle="Diagnostic queue and test requests"
              action={
                <Link href="/lab-technician/orders" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  View full queue →
                </Link>
              }
            >
              <DataTable
                columns={columns}
                rows={orders}
                rowKey={(o) => o.id}
                emptyTitle="No lab orders in queue"
              />
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
