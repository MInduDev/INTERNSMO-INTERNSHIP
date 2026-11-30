'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, EmptyState, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';

interface Notification {
  id: string;
  type: string;
  channel: string;
  status: string;
  metadata: Record<string, string>;
  createdAt: string;
  readAt: string | null;
  deliveries: Array<{ channel: string; status: 'QUEUED' | 'PROCESSING' | 'SENT' | 'FAILED'; sentAt: string | null }>;
}

interface NotificationEnvelope {
  items: Notification[];
  page: number;
  total: number;
}

export default function PatientNotificationsPage() {
  const { showToast } = useAuth();
  const [data, setData] = useState<Notification[]>([]);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  const load = useCallback(async (nextPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const [res, unread] = await Promise.all([
        apiRequest<NotificationEnvelope>(`/notifications/me?page=${nextPage}&pageSize=${pageSize}`),
        apiRequest<{ unreadCount: number }>('/notifications/me/unread-count'),
      ]);
      setData(res.items ?? []);
      setTotal(res.total ?? 0);
      setUnreadTotal(unread.unreadCount);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refreshNotifications = () => { void load(page); };
    window.addEventListener('medcore:notification', refreshNotifications);
    return () => window.removeEventListener('medcore:notification', refreshNotifications);
  }, [load, page]);

  async function markAllRead() {
    setMarking(true);
    try {
      const unread = data.filter((n) => !n.readAt);
      await Promise.all(unread.map((n) => apiRequest(`/notifications/${n.id}/read`, { method: 'PATCH' })));
      showToast('Notifications marked as read.');
      void load(page);
    } catch {
      showToast('Failed to mark notifications as read.', 'error');
      void load(page);
    } finally {
      setMarking(false);
    }
  }

  const columns: TableColumn<Notification>[] = [
    {
      key: 'type',
      header: 'Event / Update',
      render: (n) => (
        <div className="flex items-center gap-2">
          {!n.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-[#1266B1]" />}
          <span className="font-medium">{n.type.replace(/_/g, ' ')}</span>
        </div>
      ),
    },
    {
      key: 'channel',
      header: 'Channel',
      render: (n) => <span className="text-xs text-[#64748B]">{n.channel}</span>,
    },
    {
      key: 'date',
      header: 'Received',
      render: (n) => <span className="text-xs">{formatDateTime(n.createdAt)}</span>,
    },
    {
      key: 'delivery',
      header: 'Delivery status',
      render: (n) => <div className="space-y-1">{n.deliveries.length ? n.deliveries.map((delivery) => {
        const label = delivery.status === 'SENT'
          ? delivery.channel === 'IN_APP' ? 'Emitted; client receipt unconfirmed' : 'Sent; provider delivery unconfirmed'
          : delivery.status === 'QUEUED' ? 'Queued'
            : delivery.status === 'PROCESSING' ? 'Processing' : 'Failed';
        return <div key={`${n.id}-${delivery.channel}`} className="text-[11px] text-[#64748B]">{delivery.channel}: {label}</div>;
      }) : <span className="text-[11px] text-[#64748B]">No delivery record</span>}</div>,
    },
    {
      key: 'read',
      header: 'Inbox',
      render: (n) => <StatusBadge status={n.readAt ? 'COMPLETED' : 'PENDING'} label={n.readAt ? 'Read' : 'Unread'} />,
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#1266B1]" />
              <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Notifications</h1>
              {unreadTotal > 0 && (
                <span className="rounded-full bg-[#1266B1] px-2 py-0.5 text-[11px] font-bold text-white">
                  {unreadTotal}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#64748B]">Updates regarding your appointments, lab results, and prescriptions</p>
          </div>
          {data.some((n) => !n.readAt) && (
            <button
              type="button"
              onClick={markAllRead}
              disabled={marking}
              className="mc-btn-secondary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" />
              {marking ? 'Marking…' : 'Mark visible as read'}
            </button>
          )}
        </div>

        {loading && <LoadingState label="Loading notifications…" />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && !error && data.length === 0 && (
          <EmptyState
            title="No notifications yet"
            description="You will receive alerts here when doctors confirm visits, lab tests are processed, or bills are finalized."
          />
        )}
        {!loading && !error && data.length > 0 && (
          <DashboardCard title={`Notifications (${total})`}>
            <DataTable columns={columns} rows={data} rowKey={(n) => n.id} />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void load(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
