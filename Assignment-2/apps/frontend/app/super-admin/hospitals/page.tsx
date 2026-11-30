'use client';

import React, { useEffect, useState } from 'react';
import { Copy, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';

interface Hospital {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
}

export default function SuperAdminHospitalsPage() {
  const { showToast } = useAuth();
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [adminInvite, setAdminInvite] = useState<{ url: string; email: string; expiresIn: number; emailQueued: boolean } | null>(null);
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: Hospital[]; total: number; page: number; pageSize: number } | Hospital[]>(
        `/hospitals?page=${p}&pageSize=${pageSize}`
      );
      let list: Hospital[] = [];
      let serverTotal = 0;
      if (Array.isArray(res)) {
        list = res;
        serverTotal = res.length;
      } else {
        list = res.items ?? [];
        serverTotal = res.total ?? 0;
      }

      const query = search.trim().toLowerCase();
      const filtered = query
        ? list.filter(
            (h) =>
              h.name?.toLowerCase().includes(query) ||
              h.slug?.toLowerCase().includes(query)
          )
        : list;

      setTotal(query ? filtered.length : serverTotal);
      setHospitals(query ? filtered.slice((p - 1) * pageSize, p * pageSize) : filtered);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load hospitals.');
    } finally {
      setLoading(false);
    }
  }

  async function toggleStatus(h: Hospital) {
    try {
      await apiRequest(`/hospitals/${h.id}/status`, {
        method: 'PATCH',
        body: { isActive: !h.isActive },
      });
      showToast(`Hospital ${h.name} ${!h.isActive ? 'activated' : 'deactivated'} successfully.`);
      void load(page);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update hospital status.', 'error');
    }
  }

  async function issueAdminSetupLink(h: Hospital) {
    try {
      const result = await apiRequest<{ invitationToken: string; invitationExpiresIn: number; adminEmail: string; invitationEmailQueued: boolean }>(`/hospitals/${h.id}/admin-invitation`, { method: 'POST' });
      setAdminInvite({
        url: `${window.location.origin}/accept-invitation?token=${encodeURIComponent(result.invitationToken)}`,
        email: result.adminEmail,
        expiresIn: result.invitationExpiresIn,
        emailQueued: result.invitationEmailQueued,
      });
      showToast(result.invitationEmailQueued ? 'Admin setup email queued.' : 'Email could not be queued; share the link manually.', result.invitationEmailQueued ? 'success' : 'error');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not generate the admin setup link.', 'error');
    }
  }

  useEffect(() => {
    setPage(1);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const columns: TableColumn<Hospital>[] = [
    {
      key: 'name',
      header: 'Hospital',
      render: (h) => (
        <div className="font-medium text-[#172B45]">{h.name}</div>
      ),
    },
    {
      key: 'slug',
      header: 'Slug / ID',
      render: (h) => <span className="font-mono text-xs text-[#64748B]">{h.slug}</span>,
    },
    {
      key: 'created',
      header: 'Onboarded',
      render: (h) => <span className="text-xs">{formatDate(h.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (h) => <StatusBadge status={h.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (h) => (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleStatus(h)}
            className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${h.isActive ? 'border-[#F6CACA] bg-[#FDECEC] text-[#C24141] hover:bg-[#FBDDDD]' : 'border-[#B7E4CA] bg-[#E7F6EF] text-[#16794A] hover:bg-[#D7F1E3]'}`}
          >
            {h.isActive ? 'Deactivate' : 'Activate'}
          </button>
          {h.isActive && <button type="button" onClick={() => void issueAdminSetupLink(h)} className="inline-flex items-center rounded-lg border border-[#BFD8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#1266B1] shadow-sm transition-colors hover:bg-[#EAF3FC]">Send setup invite</button>}
        </div>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['SUPER_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Hospitals</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">All hospitals on the MedCore platform</p>
          </div>
          <Link
            href="/super-admin/hospitals/onboard"
            className="mc-btn-primary flex items-center gap-2 rounded-xl px-4 py-2 text-xs"
          >
            <Plus className="h-4 w-4" />
            Onboard Hospital
          </Link>
        </div>

        {adminInvite && (
          <div role="status" className="rounded-xl border border-[#B7E4CA] bg-[#E7F6EF] p-4 text-sm">
            <p className="font-semibold text-[#16794A]">{adminInvite.emailQueued ? `Setup email queued for ${adminInvite.email}.` : `Email could not be queued for ${adminInvite.email}; share the link manually.`}</p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input readOnly value={adminInvite.url} className="mc-input min-w-0 flex-1 bg-white text-xs" aria-label="Hospital Admin setup link" />
              <button type="button" onClick={() => void navigator.clipboard.writeText(adminInvite.url).then(() => showToast('Setup link copied.')).catch(() => showToast('Could not copy link. Copy it manually.', 'error'))} className="mc-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-xs">
                <Copy className="h-4 w-4" /> Copy setup link
              </button>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">Link expires in {Math.floor(adminInvite.expiresIn / 3600)} hours and can be used once.</p>
          </div>
        )}

        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search hospitals..."
            className="mc-input w-full pl-9"
          />
        </div>

        {loading && <LoadingState label="Loading hospitals…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Hospitals (${total})`}>
            <DataTable
              columns={columns}
              rows={hospitals}
              rowKey={(h) => h.id}
              emptyTitle="No hospitals found"
              emptyDescription="Onboard a new hospital to get started."
            />
            <PaginationBar
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={(p) => {
                setPage(p);
                void load(p);
              }}
            />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
