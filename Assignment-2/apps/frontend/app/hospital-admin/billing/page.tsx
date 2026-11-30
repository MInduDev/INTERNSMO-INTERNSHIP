'use client';

import React, { useEffect, useState } from 'react';
import { CreditCard, DollarSign, Receipt, CheckCircle, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, formatDate } from '@/lib/format';
import type { DepartmentItem, InvoiceItem } from '@/lib/types';

interface HospitalAnalytics {
  currentSnapshot?: {
    activeDoctors?: number;
    activeBedAssignments?: number;
  };
  period?: {
    grossSuccessfulCollectionsByCurrency?: Record<string, string>;
    invoiceValueByStatus?: Record<string, Record<string, string>>;
    outstandingBalanceByCurrency?: Record<string, string>;
    appointmentsByCurrentStatus?: Array<{ id: string; status: string; count: number }>;
  };
}

interface RazorpayConfig {
  keyId: string | null;
  currency: string;
  configured: boolean;
}

export default function HospitalAdminBillingPage() {
  const { showToast } = useAuth();
  const [analytics, setAnalytics] = useState<HospitalAnalytics | null>(null);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [gatewayConfig, setGatewayConfig] = useState<RazorpayConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [deptFee, setDeptFee] = useState<string>('');
  const [savingFee, setSavingFee] = useState(false);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  async function loadData(fromFilter?: string, toFilter?: string) {
    setLoading(true);
    setError('');
    try {
      const activeFrom = fromFilter !== undefined ? fromFilter : dateFrom;
      const activeTo = toFilter !== undefined ? toFilter : dateTo;
      const queryParams = new URLSearchParams();
      if (activeFrom) queryParams.set('from', activeFrom);
      if (activeTo) queryParams.set('to', activeTo);
      const analyticsUrl = `/analytics/hospital${queryParams.toString() ? `?${queryParams.toString()}` : ''}`;
      const rangeSuffix = queryParams.toString() ? `&${queryParams.toString()}` : '';

      const [analyticsRes, deptsRes, invoicesRes, configRes] = await Promise.all([
        apiRequest<HospitalAnalytics>(analyticsUrl),
        apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500'),
        apiRequest<{ items: InvoiceItem[] }>(`/invoices?page=1&pageSize=10${rangeSuffix}`),
        apiRequest<RazorpayConfig>('/payments/razorpay/config'),
      ]);

      setAnalytics(analyticsRes);
      setDepartments(deptsRes.items ?? []);
      setInvoices(invoicesRes.items ?? []);
      setGatewayConfig(configRes);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load billing configuration.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function handleUpdateFee(deptId: string) {
    const feeNum = Number(deptFee);
    if (!/^\d+(?:\.\d{1,2})?$/.test(deptFee) || !Number.isFinite(feeNum) || feeNum < 0) {
      showToast('Enter a non-negative consultation fee with at most two decimal places.', 'error');
      return;
    }
    setSavingFee(true);
    try {
      await apiRequest(`/hospitals/me/departments/${deptId}`, {
        method: 'PATCH',
        body: { consultationFee: feeNum },
      });
      showToast('Department consultation fee updated successfully.');
      setEditingDeptId(null);
      setDeptFee('');
      const updatedDepts = await apiRequest<{ items: DepartmentItem[] }>('/hospitals/me/departments?page=1&pageSize=500');
      setDepartments(updatedDepts.items ?? []);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update consultation fee.', 'error');
    } finally {
      setSavingFee(false);
    }
  }

  const deptColumns: TableColumn<DepartmentItem>[] = [
    {
      key: 'name',
      header: 'Department',
      render: (d) => <span className="font-semibold text-[#172B45]">{d.name}</span>,
    },
    {
      key: 'code',
      header: 'Code',
      render: (d) => <span className="font-mono text-xs text-[#64748B]">{d.code || '—'}</span>,
    },
    {
      key: 'fee',
      header: 'Consultation Fee Amount',
      align: 'right',
      render: (d) => {
        if (editingDeptId === d.id) {
          return (
            <div className="flex items-center justify-end gap-1.5">
              <input
                type="number"
                min="0"
                step="0.01"
                className="mc-input w-24 py-1 text-right text-xs"
                value={deptFee}
                onChange={(e) => setDeptFee(e.target.value)}
              />
              <button
                type="button"
                disabled={savingFee}
                onClick={() => void handleUpdateFee(d.id)}
                className="rounded-lg bg-[#1266B1] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1266B1]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingDeptId(null)}
                className="rounded-lg border border-[#E1EAF3] px-2 py-1 text-[11px] text-[#64748B] hover:bg-[#F1F6FC]"
              >
                Cancel
              </button>
            </div>
          );
        }
        return (
          <div className="flex items-center justify-end gap-2">
            <span className="font-medium text-[#172B45]">{Number(d.consultationFee ?? 0).toFixed(2)}</span>
            <button
              type="button"
              onClick={() => {
                setEditingDeptId(d.id);
                setDeptFee(String(d.consultationFee ?? 0));
              }}
              className="text-xs font-semibold text-[#1266B1] hover:underline"
            >
              Edit
            </button>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <StatusBadge status={d.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ];

  const invoiceColumns: TableColumn<InvoiceItem>[] = [
    {
      key: 'num',
      header: 'Invoice #',
      render: (inv) => <span className="font-mono font-semibold text-[#1266B1]">{inv.invoiceNumber}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      render: (inv) => <span className="text-xs">{formatDate(inv.createdAt)}</span>,
    },
    {
      key: 'amount',
      header: 'Total Payable',
      align: 'right',
      render: (inv) => <span className="font-semibold text-[#172B45]">{formatCurrency(inv.totalAmount, inv.currencyCode)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (inv) => <StatusBadge status={inv.status} />,
    },
  ];

  return (
    <AppShell allowedRoles={['HOSPITAL_ADMIN']}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Billing &amp; Financial Reporting</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Consultation fee schedules, currency-separated payment reports, and invoice ledger</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-[#E1EAF3] bg-white px-2.5 py-1.5 text-xs shadow-sm">
              <span className="text-[#64748B]">From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  void loadData(e.target.value, dateTo);
                }}
                className="bg-transparent text-xs text-[#172B45] outline-none"
              />
              <span className="text-[#64748B]">To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  void loadData(dateFrom, e.target.value);
                }}
                className="bg-transparent text-xs text-[#172B45] outline-none"
              />
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                    void loadData('', '');
                  }}
                  className="ml-1 text-[11px] font-semibold text-[#DC5555] hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="mc-btn-secondary flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {loading && <LoadingState label="Loading billing &amp; revenue configuration..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData()} />}

        {!loading && !error && (() => {
          const collections = analytics?.period?.grossSuccessfulCollectionsByCurrency ?? {};
          const invoiceStatusMap = analytics?.period?.invoiceValueByStatus ?? {};
          const outstandingMap = analytics?.period?.outstandingBalanceByCurrency ?? {};
          const currencies = [...new Set([...Object.keys(collections), ...Object.keys(outstandingMap), ...Object.values(invoiceStatusMap).flatMap((amounts: Record<string, string>) => Object.keys(amounts))])];

          return (
            <>
              {/* KPI Summary Cards */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard
                  label="Currencies with Collections"
                  value={Object.keys(collections).length}
                  hint="See separated amounts below"
                  icon={<DollarSign className="h-5 w-5" />}
                  tone="green"
                />
                <StatCard
                  label="Currencies with Invoice Values"
                  value={new Set(Object.values(invoiceStatusMap).flatMap((amounts: Record<string, string>) => Object.keys(amounts))).size}
                  hint="No cross-currency sum"
                  icon={<Receipt className="h-5 w-5" />}
                  tone="blue"
                />
                <StatCard
                  label="Currencies with Outstanding Balances"
                  value={Object.keys(outstandingMap).length}
                  hint="See separated amounts below"
                  icon={<CreditCard className="h-5 w-5" />}
                  tone="navy"
                />
                <StatCard
                  label="Recent Invoices Loaded"
                  value={invoices.length}
                  icon={<CheckCircle className="h-5 w-5" />}
                  tone="green"
                />
              </div>

              <DashboardCard title="Financial amounts by currency" subtitle="Invoice values use invoice creation date; collections use verification date; outstanding is measured at period end">
                {currencies.length === 0 ? <p className="py-3 text-xs text-[#64748b]">No invoice, outstanding-balance or successful-collection amounts were found in this period.</p> : <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{currencies.map((currency) => <div key={currency} className="rounded-xl border border-[#E1EAF3] p-4"><h3 className="font-semibold">{currency}</h3><div className="mt-2 space-y-1 text-xs">{Object.entries(invoiceStatusMap).map(([status, amountByCurrency]) => <p key={status}>{status} invoice value: {formatCurrency(amountByCurrency[currency] ?? 0, currency)}</p>)}<p>Outstanding: {formatCurrency(outstandingMap[currency] ?? 0, currency)}</p><p>Successful collections: {formatCurrency(collections[currency] ?? 0, currency)}</p></div></div>)}</div>}
              </DashboardCard>

            {/* Department Consultation Fee Schedule */}
            <DashboardCard
              title="Department Consultation Fee Schedule"
              subtitle="Configure persisted baseline consultation fee amounts. Currency and tax rules await owner policy approval."
            >
              <DataTable
                columns={deptColumns}
                rows={departments}
                rowKey={(d) => d.id}
                emptyTitle="No departments found"
              />
            </DashboardCard>

            {/* Payment Gateway & Policy Overview */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <DashboardCard title="Payment Integration Settings" subtitle="Environment-provided gateway settings; secret credentials are not editable here">
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-[#E1EAF3] pb-2">
                    <span className="text-[#64748B]">Gateway Configuration</span>
                    <span className="font-semibold text-[#172B45]">{gatewayConfig ? (gatewayConfig.configured ? 'Configured' : 'Not configured') : 'Unavailable'}</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[#E1EAF3] pb-2">
                    <span className="text-[#64748B]">Payment Currency from API</span>
                    <span className="font-mono font-semibold text-[#172B45]">{gatewayConfig?.configured ? gatewayConfig.currency : 'Unavailable'}</span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[#E1EAF3] pb-2">
                    <span className="text-[#64748B]">Public Key</span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {gatewayConfig?.keyId ? `${gatewayConfig.keyId.slice(0, 12)}…` : 'Unavailable'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[#64748B]">Counter Cash Collection</span>
                    <span className="font-semibold text-[#20A36B]">Enabled (Accountant Desk)</span>
                  </div>
                </div>
              </DashboardCard>

              <DashboardCard title="Approved Billing Policy (PRD &amp; Owner Decisions)" subtitle="Audited financial controls">
                <div className="space-y-2.5 text-xs text-[#64748B]">
                  <p>
                    <strong className="text-[#172B45]">OD-PAY-02:</strong> One full successful payment per invoice. Partial payments and refunds are not permitted.
                  </p>
                  <p>
                    <strong className="text-[#172B45]">OD-PAY-03:</strong> Fixed invoice line items for consultation, lab orders, pharmacy dispensing, and room/bed placement without inferred arbitrary discounts.
                  </p>
                  <p>
                    <strong className="text-[#172B45]">Client Trust Guard:</strong> Razorpay payments are verified server-side with HMAC-SHA256 signatures before invoices transition to PAID.
                  </p>
                </div>
              </DashboardCard>
            </div>

            {/* Recent Invoices */}
            <DashboardCard title="Recent Invoices Ledger" subtitle="Latest hospital billing transactions">
              <DataTable
                columns={invoiceColumns}
                rows={invoices}
                rowKey={(inv) => inv.id}
                emptyTitle="No invoices recorded"
              />
            </DashboardCard>
          </>
        );})()}
      </div>
    </AppShell>
  );
}
