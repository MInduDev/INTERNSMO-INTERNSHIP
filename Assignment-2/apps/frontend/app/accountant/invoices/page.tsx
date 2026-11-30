'use client';

import React, { useEffect, useState } from 'react';
import { Search, Eye, CheckCircle } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatCurrency, formatDate } from '@/lib/format';
import type { InvoiceItem } from '@/lib/types';
import { InvoiceCreateDialog } from '@/components/invoice-create-dialog';

export default function AccountantInvoicesPage() {
  const { showToast } = useAuth();
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const pageSize = 15;

  // Invoice Detail Modal
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [addItemsOpen, setAddItemsOpen] = useState(false);

  async function loadData(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<{ items: InvoiceItem[]; total: number }>(`/invoices?${params}`);
      setInvoices(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    void loadData(1);
  }, [search]);

  async function openInvoiceDetail(id: string) {
    setLoadingDetail(true);
    setSelectedInvoice(null);
    try {
      const detailed = await apiRequest<InvoiceItem>(`/invoices/${id}`);
      setSelectedInvoice(detailed);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load invoice details.', 'error');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleFinalize(id: string) {
    setFinalizing(true);
    try {
      await apiRequest(`/invoices/${id}/finalize`, { method: 'PATCH' });
      showToast('Invoice finalized successfully.');
      await openInvoiceDetail(id);
      void loadData(page);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to finalize invoice.', 'error');
    } finally {
      setFinalizing(false);
    }
  }

  const columns: TableColumn<InvoiceItem>[] = [
    {
      key: 'number',
      header: 'Invoice #',
      render: (inv) => (
        <button
          type="button"
          onClick={() => void openInvoiceDetail(inv.id)}
          className="font-mono font-semibold text-[#1266B1] hover:underline"
        >
          {inv.invoiceNumber}
        </button>
      ),
    },
    {
      key: 'date',
      header: 'Generated Date',
      render: (inv) => <span className="text-xs">{formatDate(inv.createdAt)}</span>,
    },
    {
      key: 'subtotal',
      header: 'Subtotal',
      align: 'right',
      render: (inv) => <span className="text-xs text-[#64748B]">{formatCurrency(inv.subtotal, inv.currencyCode)}</span>,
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
    {
      key: 'actions',
      header: 'Action',
      render: (inv) => (
        <button
          type="button"
          onClick={() => void openInvoiceDetail(inv.id)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline"
        >
          <Eye className="h-3.5 w-3.5" /> View
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['ACCOUNTANT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Invoices Ledger</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Audit trail of patient bills, line items, and finalized balances</p>
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice number..."
            className="mc-input w-full pl-9"
          />
        </div>
        <button type="button" className="mc-btn-primary rounded-xl px-4 py-2 text-xs" onClick={() => setCreateOpen(true)}>Create Draft Invoice</button>

        {loading && <LoadingState label="Loading invoice records..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Invoices (${total})`}>
            <DataTable
              columns={columns}
              rows={invoices}
              rowKey={(inv) => inv.id}
              emptyTitle="No invoices found"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void loadData(p); }} />
          </DashboardCard>
        )}

        {/* Invoice Detail Modal */}
        {Boolean(selectedInvoice || loadingDetail) && (
          <ModalDialog
            open={Boolean(selectedInvoice || loadingDetail)}
            title={selectedInvoice ? `Invoice ${selectedInvoice.invoiceNumber}` : 'Loading Invoice...'}
            onClose={() => setSelectedInvoice(null)}
          >
            {loadingDetail && <LoadingState label="Fetching invoice line items..." />}
            {!loadingDetail && selectedInvoice && (
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-[#E1EAF3] pb-3">
                  <div>
                    <span className="text-xs text-[#64748B]">Status:</span>
                    <div className="mt-1"><StatusBadge status={selectedInvoice.status} /></div>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-[#64748B]">Total Payable:</span>
                    <p className="text-lg font-bold text-[#172B45]">
                      {formatCurrency(selectedInvoice.totalAmount, selectedInvoice.currencyCode)}
                    </p>
                  </div>
                </div>

                {/* Line Items */}
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#172B45]">Billable Items</h4>
                  {selectedInvoice.items && selectedInvoice.items.length > 0 ? (
                    <div className="divide-y divide-[#E1EAF3] rounded-xl border border-[#E1EAF3] bg-white overflow-hidden text-xs">
                      {selectedInvoice.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between p-3">
                          <div>
                            <p className="font-semibold text-[#172B45]">{item.description}</p>
                            <p className="text-[11px] text-[#64748B]">
                              Qty: {item.quantity} · Rate: {formatCurrency(item.unitPrice, selectedInvoice.currencyCode)}
                            </p>
                          </div>
                          <span className="font-semibold text-[#172B45]">
                            {formatCurrency(item.lineTotal, selectedInvoice.currencyCode)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-[#E1EAF3] p-4 text-center text-xs text-[#64748B]">
                      No service line items attached yet.
                    </p>
                  )}
                </div>

                {/* Payment attempts */}
                {selectedInvoice.paymentAttempts && selectedInvoice.paymentAttempts.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#172B45]">Payment Attempts</h4>
                    <div className="divide-y divide-[#E1EAF3] rounded-xl border border-[#E1EAF3] bg-white overflow-hidden text-xs">
                      {selectedInvoice.paymentAttempts.map((pa) => (
                        <div key={pa.id} className="flex items-center justify-between p-2.5">
                          <div>
                            <span className="font-semibold text-[#172B45]">{pa.method}</span>
                            <span className="ml-2 text-[11px] text-[#64748B]">#{pa.id.slice(0, 8)}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{formatCurrency(pa.amount, pa.currencyCode)}</span>
                            <StatusBadge status={pa.status} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex justify-between items-center pt-3 border-t border-[#E1EAF3]">
                  <button
                    type="button"
                    onClick={() => setSelectedInvoice(null)}
                    className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Close
                  </button>
                  {selectedInvoice.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => setAddItemsOpen(true)}
                      className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold"
                    >
                      Add Line Items
                    </button>
                  )}
                  {selectedInvoice.status === 'DRAFT' && (
                    <button
                      type="button"
                      disabled={finalizing}
                      onClick={() => void handleFinalize(selectedInvoice.id)}
                      className="mc-btn-primary flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle className="h-4 w-4" />
                      {finalizing ? 'Finalizing…' : 'Finalize Invoice'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </ModalDialog>
        )}
        <InvoiceCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => { setPage(1); void loadData(1); }} />
        <InvoiceCreateDialog open={addItemsOpen} onClose={() => setAddItemsOpen(false)} onCreated={() => { if (selectedInvoice) void openInvoiceDetail(selectedInvoice.id); void loadData(page); }} draftInvoice={selectedInvoice?.status === 'DRAFT' ? selectedInvoice : null} />
      </div>
    </AppShell>
  );
}
