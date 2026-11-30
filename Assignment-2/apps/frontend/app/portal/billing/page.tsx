'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/format';
import type { InvoiceItem } from '@/lib/types';
import { useAuth } from '@/lib/auth-context';

interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutInstance {
  open(): void;
  on(event: 'payment.failed', callback: () => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

function loadRazorpayCheckout(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function PatientBillingPage() {
  const { showToast } = useAuth();
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 15;

  async function loadData(nextPage = 1) {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: InvoiceItem[]; total: number }>(`/invoices?page=${nextPage}&pageSize=${pageSize}`);
      setInvoices(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load billing history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const columns: TableColumn<InvoiceItem>[] = [
    {
      key: 'num',
      header: 'Invoice #',
      render: (i) => <span className="font-mono font-semibold text-[#1266B1]">{i.invoiceNumber}</span>,
    },
    {
      key: 'date',
      header: 'Date',
      render: (i) => <span className="text-xs">{formatDate(i.createdAt)}</span>,
    },
    {
      key: 'amount',
      header: 'Amount Payable',
      align: 'right',
      render: (i) => <span className="font-semibold text-[#172B45]">{formatCurrency(i.totalAmount, i.currencyCode)}</span>,
    },
    {
      key: 'status',
      header: 'Payment Status',
      render: (i) => {
        const latestAttempt = [...(i.paymentAttempts ?? [])].sort((left, right) => (right.createdAt ?? '').localeCompare(left.createdAt ?? ''))[0];
        return <div className="space-y-1"><StatusBadge status={i.status === 'PAID' ? 'PAID' : latestAttempt?.status ?? i.status} />{latestAttempt?.status === 'INITIATED' && i.status !== 'PAID' && <p className="text-[10px] text-amber-700">Awaiting provider confirmation</p>}</div>;
      },
    },
    {
      key: 'action',
      header: 'Action',
      render: (i) => i.status === 'FINALIZED'
        ? (
          <button
            type="button"
            className="mc-btn-primary rounded-lg px-3 py-1.5 text-xs"
            disabled={paying !== null}
            onClick={() => void startPayment(i)}
          >
            {paying === i.id ? 'Starting…' : i.paymentAttempts?.some((attempt) => attempt.status === 'INITIATED') ? 'Continue payment' : i.paymentAttempts?.some((attempt) => attempt.status === 'FAILED') ? 'Retry payment' : 'Pay with Razorpay'}
          </button>
        )
        : <span className="text-xs text-[#64748B]">{i.status === 'PAID' ? 'Paid' : 'Not payable'}</span>,
    },
  ];

  async function startPayment(invoice: InvoiceItem) {
    setPaying(invoice.id);
    let checkoutOpened = false;
    let attemptId: string | null = null;
    try {
      const loaded = await loadRazorpayCheckout();
      if (!loaded || !window.Razorpay) throw new Error('Razorpay checkout could not be loaded.');
      const config = await apiRequest<{ keyId: string | null; currency: string; configured?: boolean }>('/payments/razorpay/config');
      if (!config.keyId) throw new Error('Razorpay test credentials are not configured.');
      const attempt = await apiRequest<{ id: string; providerOrderId: string | null }>('/payments/razorpay/initiate', {
        method: 'POST',
        body: { invoiceId: invoice.id },
      });
      attemptId = attempt.id;
      if (!attempt.providerOrderId) throw new Error('Razorpay did not return a payment order.');
      const checkout = new window.Razorpay({
        key: config.keyId,
        amount: Math.round(Number(invoice.totalAmount) * 100),
        currency: config.currency,
        order_id: attempt.providerOrderId,
        name: 'MedCore HMS',
        description: `Invoice ${invoice.invoiceNumber}`,
        'handler': async (response: RazorpayCheckoutResponse) => {
          try {
            const verified = await apiRequest<{ status: string }>('/payments/razorpay/verify', {
              method: 'POST',
              body: { paymentAttemptId: attempt.id, razorpayOrderId: response.razorpay_order_id, razorpayPaymentId: response.razorpay_payment_id, razorpaySignature: response.razorpay_signature },
            });
            if (verified.status !== 'SUCCEEDED') throw new Error('Payment is not confirmed yet. Refresh the invoice status shortly.');
            showToast('Payment verified successfully.');
            await loadData(page);
          } catch (err: unknown) {
            showToast(err instanceof Error ? err.message : 'Payment verification failed.', 'error');
            await loadData(page);
          } finally {
            setPaying(null);
          }
        },
        modal: { ondismiss: async () => {
          if (attemptId) await loadData(page);
          setPaying(null);
        } },
      });
      checkout.on('payment.failed', () => {
        showToast('The provider reported a failed payment. The invoice will remain payable after status refresh.', 'error');
        if (attemptId) void loadData(page);
        setPaying(null);
      });
      checkout.open();
      checkoutOpened = true;
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Unable to start payment.', 'error');
    } finally {
      if (!checkoutOpened) setPaying((current) => current === invoice.id ? null : current);
    }
  }

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Billing &amp; Invoices</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Consultation receipts, diagnostics charges, and outstanding balances</p>
        </div>

        {loading && <LoadingState label="Loading billing statements..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Invoices (${total})`}>
            <DataTable
              columns={columns}
              rows={invoices}
              rowKey={(i) => i.id}
              emptyTitle="No invoices on record"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}
      </div>
    </AppShell>
  );
}
