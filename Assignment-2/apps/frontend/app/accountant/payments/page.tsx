'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/format';
import type { PaymentAttemptItem } from '@/lib/types';
import { useAuth } from '@/lib/auth-context';

export default function AccountantPaymentsPage() {
  const { showToast } = useAuth();
  const [payments, setPayments] = useState<PaymentAttemptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [receiptNote, setReceiptNote] = useState('');
  const [recording, setRecording] = useState(false);
  const pageSize = 15;

  async function recordCashPayment() {
    if (!invoiceId.trim()) {
      showToast('Invoice ID is required.', 'error');
      return;
    }
    setRecording(true);
    try {
      await apiRequest('/payments/cash', {
        method: 'POST',
        body: { invoiceId: invoiceId.trim(), receiptNote: receiptNote.trim() || undefined },
      });
      showToast('Cash payment recorded and invoice marked paid.');
      setInvoiceId('');
      setReceiptNote('');
      await loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Unable to record cash payment.', 'error');
    } finally {
      setRecording(false);
    }
  }

  async function loadData(p = 1, from = dateFrom, to = dateTo, statusFilter = status, methodFilter = method) {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      if (from) query.set('from', from);
      if (to) query.set('to', to);
      if (statusFilter) query.set('status', statusFilter);
      if (methodFilter) query.set('method', methodFilter);
      const res = await apiRequest<{ items: PaymentAttemptItem[]; total: number; page: number; pageSize: number } | PaymentAttemptItem[]>(`/payments/history?${query}`);
      if (Array.isArray(res)) {
        setTotal(res.length);
        const start = (p - 1) * pageSize;
        setPayments(res.slice(start, start + pageSize));
      } else {
        setTotal(res.total ?? 0);
        setPayments(res.items ?? []);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load payments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(1);
  }, []);

  const columns: TableColumn<PaymentAttemptItem>[] = [
    {
      key: 'id',
      header: 'Transaction ID',
      render: (p) => <span className="font-mono text-xs font-semibold text-[#172B45]">#{p.id.slice(0, 8)}</span>,
    },
    {
      key: 'method',
      header: 'Payment Mode',
      render: (p) => <span className="text-xs font-semibold">{p.method}</span>,
    },
    {
      key: 'amount',
      header: 'Settlement Amount',
      align: 'right',
      render: (p) => <span className="font-semibold text-[#172B45]">{formatCurrency(p.amount, p.currencyCode)}</span>,
    },
    {
      key: 'time',
      header: 'Initiated At',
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
    <AppShell allowedRoles={['ACCOUNTANT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Payments &amp; Collections</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Payment attempt reconciliation for Razorpay and counter cash. Stripe remains deferred.</p>
        </div>

        <DashboardCard title="Payment Initiation Period" subtitle="Date filters use the hospital timezone and filter payment-attempt initiation dates">
          <div className="flex flex-wrap items-end gap-3"><label className="text-xs">From<input className="mc-input mt-1 block" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label><label className="text-xs">Through<input className="mc-input mt-1 block" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label><label className="text-xs">Status<select className="mc-input mt-1 block" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{['INITIATED', 'SUCCEEDED', 'FAILED', 'CANCELLED'].map((value) => <option key={value}>{value}</option>)}</select></label><label className="text-xs">Method<select className="mc-input mt-1 block" value={method} onChange={(event) => setMethod(event.target.value)}><option value="">All methods</option>{['RAZORPAY', 'CASH', 'STRIPE'].map((value) => <option key={value}>{value}</option>)}</select></label><button className="mc-btn-primary rounded-xl px-4 py-2 text-xs" type="button" onClick={() => { setPage(1); void loadData(1, dateFrom, dateTo, status, method); }}>Apply filters</button><button className="mc-btn-secondary rounded-xl px-4 py-2 text-xs" type="button" onClick={() => { setDateFrom(''); setDateTo(''); setStatus(''); setMethod(''); setPage(1); void loadData(1, '', '', '', ''); }}>Clear</button></div>
        </DashboardCard>

        <DashboardCard title="Record Cash Collection">
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <label className="text-xs font-semibold text-[#64748B]">
              Invoice ID
              <input
                value={invoiceId}
                onChange={(event) => setInvoiceId(event.target.value)}
                className="mc-input mt-1 w-full"
                placeholder="Invoice UUID"
              />
            </label>
            <label className="text-xs font-semibold text-[#64748B]">
              Receipt Note
              <input
                value={receiptNote}
                onChange={(event) => setReceiptNote(event.target.value)}
                className="mc-input mt-1 w-full"
                placeholder="Optional"
              />
            </label>
            <button
              type="button"
              className="mc-btn-primary rounded-xl px-4 py-2.5 text-xs"
              disabled={recording}
              onClick={() => void recordCashPayment()}
            >
              {recording ? 'Recording…' : 'Record Payment'}
            </button>
          </div>
        </DashboardCard>

        {loading && <LoadingState label="Loading payment transactions..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Payment Attempts (${total})`}>
            <DataTable
              columns={columns}
              rows={payments}
              rowKey={(p) => p.id}
              emptyTitle="No payment transactions recorded"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
