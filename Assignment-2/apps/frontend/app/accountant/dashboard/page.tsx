'use client';

import React, { useEffect, useState } from 'react';
import { CreditCard, TrendingUp, Receipt, DollarSign } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, formatDate } from '@/lib/format';
import type { InvoiceItem } from '@/lib/types';

interface CurrencyTotals {
  [currency: string]: string;
}

interface HospitalAnalytics {
  timezone?: string;
  period?: {
    grossSuccessfulCollectionsByCurrency?: CurrencyTotals;
    invoiceValueByStatus?: Record<string, CurrencyTotals>;
    outstandingBalanceByCurrency?: CurrencyTotals;
  };
}

interface InvoiceReport {
  count: number;
  byCurrency: Record<string, {
    count: number;
    byStatus: Record<string, { count: number; invoiceValue: string }>;
  }>;
}

export default function AccountantDashboardPage() {
  const { user } = useAuth();
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [paymentTotal, setPaymentTotal] = useState(0);
  const [analytics, setAnalytics] = useState<HospitalAnalytics | null>(null);
  const [invoiceReport, setInvoiceReport] = useState<InvoiceReport | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const range = new URLSearchParams();
      if (dateFrom) range.set('from', dateFrom);
      if (dateTo) range.set('to', dateTo);
      const suffix = range.toString() ? `&${range.toString()}` : '';
      const analyticsSuffix = range.toString() ? `?${range.toString()}` : '';
      const [invRes, payRes, analyticsRes, billingReport] = await Promise.all([
        apiRequest<{ items: InvoiceItem[]; total: number }>(`/invoices?page=1&pageSize=10${suffix}`),
        apiRequest<{ items: unknown[]; total: number }>(`/payments/history?page=1&pageSize=1${suffix}`),
        apiRequest<HospitalAnalytics>(`/analytics/hospital${analyticsSuffix}`),
        apiRequest<InvoiceReport>(`/invoices/reports/summary${analyticsSuffix}`),
      ]);
      setInvoices(invRes.items ?? []);
      setPaymentTotal(payRes.total ?? 0);
      setAnalytics(analyticsRes);
      setInvoiceReport(billingReport);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load accounting data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const collections = analytics?.period?.grossSuccessfulCollectionsByCurrency ?? {};
  const invoiceStatusMap = analytics?.period?.invoiceValueByStatus ?? {};
  const outstandingMap = analytics?.period?.outstandingBalanceByCurrency ?? {};
  const currencies = [...new Set([...Object.keys(collections), ...Object.keys(outstandingMap), ...Object.values(invoiceStatusMap).flatMap((amounts: Record<string, string>) => Object.keys(amounts))])];

  const totalPaid = invoices.filter((i) => i.status === 'PAID').length;

  // Keep invoice values, outstanding balances and successful collections as distinct measures.
  const chartForCurrency = (currency: string) => [
    { status: 'Draft invoice value', amount: parseFloat(invoiceStatusMap.DRAFT?.[currency] ?? '0') || 0 },
    { status: 'Finalized invoice value', amount: parseFloat(invoiceStatusMap.FINALIZED?.[currency] ?? '0') || 0 },
    { status: 'Paid invoice value', amount: parseFloat(invoiceStatusMap.PAID?.[currency] ?? '0') || 0 },
    { status: 'Outstanding balance', amount: parseFloat(outstandingMap[currency] ?? '0') || 0 },
    { status: 'Successful collections', amount: parseFloat(collections[currency] ?? '0') || 0 },
  ];

  const invColumns: TableColumn<InvoiceItem>[] = [
    {
      key: 'num',
      header: 'Invoice #',
      render: (i) => <span className="font-mono text-xs font-semibold text-[#1266B1]">{i.invoiceNumber}</span>,
    },
    {
      key: 'amount',
      header: 'Total',
      align: 'right',
      render: (i) => <span className="font-medium text-[#172B45]">{formatCurrency(i.totalAmount, i.currencyCode)}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      render: (i) => <span className="text-xs">{formatDate(i.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (i) => <StatusBadge status={i.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={['ACCOUNTANT']}>
      <div className="space-y-5">
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Financial Accounts &amp; Audit Station,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Accountant {user?.firstName} {user?.lastName}</h1>
              <p className="mt-1 text-xs opacity-80">Hospital invoice and payment reporting</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/accountant/invoices"
                className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
              >
                Invoices Ledger
              </Link>
              <Link
                href="/accountant/payments"
                className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30"
              >
                Payment Transactions
              </Link>
            </div>
          </div>
        </div>

        {loading && <LoadingState label="Loading financial balances..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && (
          <>
            <DashboardCard title="Reporting Period" subtitle={`Hospital-local date boundaries${analytics?.timezone ? ` (${analytics.timezone})` : ''}. Invoice values use invoice creation date; collections use verification date; outstanding is measured at period end.`}>
              <div className="flex flex-wrap items-end gap-3"><label className="text-xs">From<input className="mc-input mt-1 block" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label><label className="text-xs">Through<input className="mc-input mt-1 block" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label><button className="mc-btn-primary rounded-xl px-4 py-2 text-xs" onClick={() => void loadData()}>Apply period</button></div>
            </DashboardCard>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Currencies Reported" value={currencies.length} hint="See separate totals below" icon={<DollarSign className="h-5 w-5" />} tone="blue" />
              <StatCard label="Payment Attempts in Period" value={paymentTotal} icon={<TrendingUp className="h-5 w-5" />} tone="green" />
              <StatCard label="Outstanding Currency Balances" value={Object.keys(outstandingMap).length} hint="No cross-currency aggregate" icon={<CreditCard className="h-5 w-5" />} tone="navy" />
              <StatCard label="Settled in Recent Invoices" value={totalPaid} hint={`From the ${invoices.length} most recent invoices loaded`} icon={<Receipt className="h-5 w-5" />} tone="green" />
            </div>

            {/* Graphical Financial Reconciliation Chart (REP-001 & REP-003) */}
            {currencies.map((currency) => <DashboardCard key={currency} title={`Financial Report (${currency})`} subtitle="Invoice values, outstanding balance and successful collections are separate measures">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartForCurrency(currency)} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E1EAF3" />
                    <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(value) => [formatCurrency(Number(value), currency), 'Amount']} contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                    <Bar dataKey="amount" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </DashboardCard>)}
            {currencies.length === 0 && <DashboardCard title="No financial activity in this period"><p className="py-3 text-xs text-[#64748b]">No invoice, outstanding-balance or successful-collection amounts were found for the selected hospital-local dates.</p></DashboardCard>}

            {invoiceReport && <DashboardCard title="Invoice Ledger Summary" subtitle={`${invoiceReport.count} invoices in the selected creation-date period; values remain grouped by currency`}>
              {Object.keys(invoiceReport.byCurrency).length === 0 ? <p className="py-3 text-xs text-[#64748b]">No invoices were created in this period.</p> : <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{Object.entries(invoiceReport.byCurrency).map(([currency, summary]) => <div key={currency} className="rounded-xl border border-[#E1EAF3] p-4"><h3 className="font-semibold">{currency} · {summary.count} invoices</h3><div className="mt-2 space-y-1 text-xs">{Object.entries(summary.byStatus).map(([status, value]) => <p key={status}>{status}: {value.count} · {formatCurrency(value.invoiceValue, currency)}</p>)}</div></div>)}</div>}
            </DashboardCard>}

            <DashboardCard
              title="Recent Invoices"
              action={
                <Link href="/accountant/invoices" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  View all →
                </Link>
              }
            >
              <DataTable
                columns={invColumns}
                rows={invoices}
                rowKey={(i) => i.id}
                emptyTitle="No invoices recorded"
              />
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
