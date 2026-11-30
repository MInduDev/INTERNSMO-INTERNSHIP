'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { MedicineBatchItem } from '@/lib/types';

export default function PharmacistAlertsPage() {
  const { user } = useAuth();
  const [expiring, setExpiring] = useState<MedicineBatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadAlerts() {
      setLoading(true);
      setError('');
      try {
        const expiringRes = await apiRequest<MedicineBatchItem[]>('/pharmacy/expiry-alerts?days=30');
        setExpiring(Array.isArray(expiringRes) ? expiringRes : []);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load stock alerts.');
      } finally {
        setLoading(false);
      }
    }
    void loadAlerts();
  }, [user?.hospitalId]);

  const columns: TableColumn<MedicineBatchItem>[] = [
    {
      key: 'batch',
      header: 'Batch Lot',
      render: (b) => <span className="font-mono text-xs font-semibold text-[#172B45]">{b.batchNumber}</span>,
    },
    {
      key: 'med',
      header: 'Medicine',
      render: (b) => <span className="font-medium text-[#172B45]">{b.medicine?.name ?? '—'}</span>,
    },
    {
      key: 'expiry',
      header: 'Expiry Date',
      render: (b) => <span className="text-xs font-bold text-[#DC5555]">{formatDate(b.expiresOn)}</span>,
    },
    {
      key: 'qty',
      header: 'Quantity Affected',
      render: (b) => <span className="text-xs font-semibold">{b.quantityOnHand} units</span>,
    },
  ];

  return (
    <AppShell allowedRoles={['PHARMACIST']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Stock Alerts &amp; Expiries</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Quarantine notifications and near-expiry medicine monitoring</p>
        </div>

        {loading && <LoadingState label="Scanning pharmacy stock alerts..." />}
        {!loading && error && <ErrorState message={error} />}

        {!loading && !error && (
          <DashboardCard title={`Near-Expiry Batches (${expiring.length})`} subtitle="Items reaching expiry in the next 30 days">
            <DataTable
              columns={columns}
              rows={expiring}
              rowKey={(b) => b.id}
              emptyTitle="No expiry alerts"
              emptyDescription="All batches in the dispensary have valid shelf-life."
            />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
