'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Pill } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate } from '@/lib/format';
import type { PrescriptionRecord } from '@/lib/types';

export default function PharmacistDispensingPage() {
  const { showToast } = useAuth();
  const [prescriptions, setPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<PrescriptionRecord | null>(null);
  const [dispensing, setDispensing] = useState(false);
  const [dispenseError, setDispenseError] = useState('');
  const dispenseIdempotencyKey = useRef<string | null>(null);
  const pageSize = 15;

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize) });
      const result = await apiRequest<{ items: PrescriptionRecord[]; total: number }>(`/prescriptions?${params}`);
      setPrescriptions(result.items ?? []);
      setTotal(result.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load prescriptions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(1); }, []);

  async function handleDispense() {
    if (!selected || selected.isDispensed || selected.items.some((item) => item.quantity == null)) return;
    setDispensing(true);
    setDispenseError('');
    try {
      dispenseIdempotencyKey.current ??= crypto.randomUUID();
      await apiRequest(`/pharmacy/prescriptions/${selected.id}/dispense`, {
        method: 'POST',
        body: {
          items: selected.items.map((item) => ({ prescriptionItemId: item.id })),
          idempotencyKey: dispenseIdempotencyKey.current,
        },
      });
      showToast('Prescription dispensed completely.');
      setSelected(null);
      dispenseIdempotencyKey.current = null;
      await load(page);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to dispense prescription.';
      setDispenseError(message);
      showToast(message, 'error');
    } finally {
      setDispensing(false);
    }
  }

  const hasMissingQuantity = selected?.items.some((item) => item.quantity == null) ?? false;

  const columns: TableColumn<PrescriptionRecord>[] = [
    { key: 'id', header: 'Prescription', render: (p) => <span className="font-mono text-xs font-semibold text-[#1266B1]">#{p.id.slice(0, 8)}</span> },
    { key: 'patient', header: 'Patient', render: (p) => <span className="text-xs">{p.patient ? `${p.patient.user.firstName} ${p.patient.user.lastName}` : '—'}</span> },
    { key: 'doctor', header: 'Prescribing Doctor', render: (p) => <span className="text-xs">{p.doctor ? `${p.doctor.user.firstName} ${p.doctor.user.lastName}` : '—'}</span> },
    { key: 'date', header: 'Signed', render: (p) => <span className="text-xs">{p.signedAt ? formatDate(p.signedAt) : '—'}</span> },
    { key: 'items', header: 'Lines', render: (p) => <span className="text-xs">{p.items.length}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <div className="flex items-center gap-2">
          <StatusBadge status={p.status} />
          {p.isDispensed && <span className="rounded-full bg-[#E7F6EF] px-2 py-0.5 text-[10px] font-semibold text-[#20A36B]">Dispensed</span>}
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (p) => (
        <button
          type="button"
          disabled={p.isDispensed}
          onClick={() => {
            dispenseIdempotencyKey.current = null;
            setDispenseError('');
            setSelected(p);
          }}
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1266B1] hover:underline disabled:cursor-not-allowed disabled:text-[#64748B] disabled:no-underline"
        >
          <Pill className="h-3.5 w-3.5" /> {p.isDispensed ? 'Already dispensed' : 'Review & Dispense'}
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['PHARMACIST']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Dispensing Counter</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Review signed prescriptions and dispense all line items using approved stock controls</p>
        </div>

        {loading && <LoadingState label="Loading signed prescriptions..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => load(page)} />}
        {!loading && !error && (
          <DashboardCard title={`Signed Prescriptions (${total})`}>
            <DataTable
              columns={columns}
              rows={prescriptions}
              rowKey={(p) => p.id}
              emptyTitle="No signed prescriptions awaiting fulfilment"
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(p) => { setPage(p); void load(p); }} />
          </DashboardCard>
        )}
      </div>

      <ModalDialog open={Boolean(selected)} title={`Dispense Prescription #${selected?.id.slice(0, 8)}`} onClose={() => {
        setSelected(null);
        dispenseIdempotencyKey.current = null;
        setDispenseError('');
      }} maxWidth="max-w-2xl">
        {selected && (
          <div className="space-y-4">
            <p className="text-xs text-[#64748B]">
              Complete-line dispensing is required. This action uses approved FIFO and unexpired-stock controls.
            </p>
            <div className="overflow-hidden rounded-xl border border-[#E1EAF3]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f8fafc] text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2">Medicine</th>
                    <th className="px-3 py-2">Directions</th>
                    <th className="px-3 py-2">Quantity</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.items.map((item) => (
                    <tr key={item.id} className="border-t border-[#edf2f7]">
                      <td className="px-3 py-2 font-medium text-[#172B45]">{item.medicine.name}{item.medicine.strength ? ` ${item.medicine.strength}` : ''}</td>
                      <td className="px-3 py-2">{item.dosage} · {item.frequency} · {item.durationDays} day(s)</td>
                      <td className="px-3 py-2">{item.quantity ?? 'Not specified'}{item.quantityUnit ? ` ${item.quantityUnit}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasMissingQuantity && (
              <p role="alert" className="text-xs font-medium text-[#E9A23B]">
                Dispensing is unavailable because at least one prescription line has no quantity. Contact the prescribing Doctor to correct the prescription.
              </p>
            )}
            {dispenseError && <p role="alert" className="text-xs font-medium text-[#DC5555]">{dispenseError}</p>}
            <div className="flex justify-end gap-2.5">
              <button type="button" onClick={() => setSelected(null)} className="mc-btn-secondary rounded-xl px-4 py-2 text-xs font-semibold">Cancel</button>
              <button type="button" disabled={dispensing || hasMissingQuantity || selected.isDispensed} onClick={() => void handleDispense()} className="mc-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50">
                {dispensing ? 'Dispensing...' : 'Dispense Complete Prescription'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </AppShell>
  );
}
