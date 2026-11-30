'use client';

import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, EmptyState, ErrorState, LoadingState, StatusBadge, TableColumn } from '@/components/ui';
import { ALL_ROLES } from '@/lib/roles';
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
}

interface NotificationEnvelope {
  items: Notification[];
  page: number;
  total: number;
}

export default function NotificationsPage() {
  const { user, showToast } = useAuth();
  const [data, setData] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<NotificationEnvelope>('/notifications/me?page=1&pageSize=50');
      setData(res.items ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function markAllRead() {
    setMarking(true);
    try {
      const unread = data.filter((n) => !n.readAt);
      await Promise.allSettled(unread.map((n) => apiRequest(`/notifications/${n.id}/read`, { method: 'PATCH' })));
      showToast('Notifications marked as read.');
      void load();
    } catch {
      showToast('Failed to mark notifications as read.', 'error');
    } finally {
      setMarking(false);
    }
  }

  const columns: TableColumn<Notification>[] = [
    {
      key: 'type',
      header: 'Event',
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
      header: 'Date',
      render: (n) => <span className="text-xs">{formatDateTime(n.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (n) => <StatusBadge status={n.readAt ? 'COMPLETED' : 'PENDING'} label={n.readAt ? 'Read' : 'Unread'} />,
    },
  ];

  const unreadCount = data.filter((n) => !n.readAt).length;

  return (
    <AppShell allowedRoles={ALL_ROLES}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#1266B1]" />
              <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Notifications</h1>
              {unreadCount > 0 && (
                <span className="rounded-full bg-[#1266B1] px-2 py-0.5 text-[11px] font-bold text-white">
                  {unreadCount}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#64748B]">Your inbox — {user?.role?.replace(/_/g, ' ')} workspace</p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              disabled={marking}
              className="mc-btn-secondary flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" />
              {marking ? 'Marking…' : 'Mark all as read'}
            </button>
          )}
        </div>

        {loading && <LoadingState label="Loading notifications…" />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && !error && data.length === 0 && (
          <EmptyState
            title="No notifications yet"
            description="You will receive alerts for appointments, lab reports, billing updates, and system events here."
          />
        )}
        {!loading && !error && data.length > 0 && (
          <DashboardCard title={`All Notifications (${data.length})`}>
            <DataTable columns={columns} rows={data} rowKey={(n) => n.id} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
