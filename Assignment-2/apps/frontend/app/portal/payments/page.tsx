'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/format';
import type { PaymentAttemptItem } from '@/lib/types';

export default function PatientPaymentsPage() {
  const [payments, setPayments] = useState<PaymentAttemptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  async function loadData(nextPage = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: PaymentAttemptItem[]; total: number; page: number } | PaymentAttemptItem[]>(`/payments/history?page=${nextPage}&pageSize=${pageSize}`);
      if (Array.isArray(res)) {
        setTotal(res.length);
        const start = (nextPage - 1) * pageSize;
        setPayments(res.slice(start, start + pageSize));
      } else {
        setTotal(res.total ?? 0);
        setPayments(res.items ?? []);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load transaction history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadData(1); }, []);

  const columns: TableColumn<PaymentAttemptItem>[] = [
    {
      key: 'id',
      header: 'Reference',
      render: (p) => <span className="font-mono text-xs font-semibold text-[#172B45]">#{p.id.slice(0, 8)}</span>,
    },
    {
      key: 'method',
      header: 'Method',
      render: (p) => <span className="text-xs font-semibold">{p.method}</span>,
    },
    {
      key: 'amount',
      header: 'Payment Amount',
      align: 'right',
      render: (p) => <span className="font-semibold text-[#172B45]">{formatCurrency(p.amount, p.currencyCode)}</span>,
    },
    {
      key: 'invoice',
      header: 'Invoice',
      render: (p) => <span className="font-mono text-xs">{p.invoice?.invoiceNumber ?? `#${p.invoiceId.slice(0, 8)}`}</span>,
    },
    {
      key: 'time',
      header: 'Date &amp; Time',
      render: (p) => <span className="text-xs">{p.initiatedAt ? formatDateTime(p.initiatedAt) : '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: 'receiptNote',
      header: 'Receipt Note',
      render: (p) => <span className="text-xs text-[#64748B]">{p.receiptNote || '—'}</span>,
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Payment Transactions</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Receipts and online payment confirmations</p>
        </div>

        {loading && <LoadingState label="Loading payment transactions..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Payment History (${total})`}>
            <DataTable
              columns={columns}
              rows={payments}
              rowKey={(p) => p.id}
              emptyTitle="No payment records found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
