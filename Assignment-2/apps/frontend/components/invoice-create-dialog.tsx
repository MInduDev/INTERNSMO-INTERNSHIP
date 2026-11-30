'use client';

import React, { useState } from 'react';
import { ModalDialog } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

type InvoiceLineDraft = {
  category: 'CONSULTATION' | 'LAB' | 'ROOM' | 'PROCEDURE' | 'OTHER';
  description: string;
  quantity: string;
  unitPrice: string;
  sourceId: string;
};

export function InvoiceCreateDialog({ open, onClose, onCreated, draftInvoice }: { open: boolean; onClose: () => void; onCreated: () => void; draftInvoice?: { id: string } | null }) {
  const { showToast } = useAuth();
  const [appointmentId, setAppointmentId] = useState('');
  const [patientId, setPatientId] = useState('');
  const [lines, setLines] = useState<InvoiceLineDraft[]>([{ category: 'CONSULTATION', description: '', quantity: '1', unitPrice: '', sourceId: '' }]);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    for (const line of lines) {
      if (!/^\d+(?:\.\d{1,3})?$/.test(line.quantity.trim()) || Number(line.quantity) <= 0) {
        showToast('Enter a positive quantity with at most three decimal places.', 'error');
        return;
      }
      const manual = line.category === 'ROOM' || line.category === 'PROCEDURE' || line.category === 'OTHER';
      if (manual && (!/^\d+(?:\.\d{1,2})?$/.test(line.unitPrice.trim()) || !line.description.trim())) {
        showToast('Manual charges need a description and a valid amount.', 'error');
        return;
      }
      if (line.category === 'LAB' && !line.sourceId.trim()) {
        showToast('Choose the laboratory order test ID for each lab charge.', 'error');
        return;
      }
    }
    setSaving(true);
    try {
      const items = lines.map((line) => ({
        category: line.category,
        quantity: line.quantity.trim(),
        ...(line.description.trim() ? { description: line.description.trim() } : {}),
        ...(['ROOM', 'PROCEDURE', 'OTHER'].includes(line.category) ? { unitPrice: line.unitPrice.trim() } : {}),
        ...(line.category === 'LAB' ? { sourceId: line.sourceId.trim() } : {}),
      }));
      await apiRequest(draftInvoice ? `/invoices/${draftInvoice.id}/items` : '/invoices', {
        method: 'POST',
        body: draftInvoice ? { items } : {
          appointmentId: appointmentId.trim(),
          patientId: patientId.trim(),
          items,
        },
      });
      showToast(draftInvoice ? 'Invoice draft updated with the new line items.' : 'Draft invoice created. Review its lines before finalizing.');
      setAppointmentId('');
      setPatientId('');
      setLines([{ category: 'CONSULTATION', description: '', quantity: '1', unitPrice: '', sourceId: '' }]);
      onClose();
      onCreated();
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Unable to create invoice.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalDialog open={open} title={draftInvoice ? 'Add Items to Draft Invoice' : 'Create Draft Invoice'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        <p className="text-xs text-[#64748b]">{draftInvoice ? 'Add service charges while this invoice is still a draft.' : 'Create a draft for one appointment. Consultation and lab prices are loaded from source records; room and other charges are entered manually.'}</p>
        {!draftInvoice && <><label className="block text-xs font-semibold">Appointment ID<input required className="mc-input mt-1 w-full" value={appointmentId} onChange={(event) => setAppointmentId(event.target.value)} /></label><label className="block text-xs font-semibold">Patient ID<input required className="mc-input mt-1 w-full" value={patientId} onChange={(event) => setPatientId(event.target.value)} /></label></>}
        <div className="max-h-[45vh] space-y-3 overflow-y-auto">{lines.map((line, index) => <fieldset key={index} className="space-y-2 rounded-xl border border-[#E1EAF3] p-3"><div className="flex items-center justify-between"><legend className="text-xs font-semibold">Invoice item {index + 1}</legend>{lines.length > 1 && <button type="button" className="text-xs text-red-600" onClick={() => setLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>}</div>
          <label className="block text-xs font-semibold">Charge type<select className="mc-input mt-1 w-full" value={line.category} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, category: event.target.value as InvoiceLineDraft['category'] } : item))}>{['CONSULTATION', 'LAB', 'ROOM', 'PROCEDURE', 'OTHER'].map((category) => <option key={category}>{category}</option>)}</select></label>
          {line.category === 'LAB' && <label className="block text-xs font-semibold">Lab order test ID<input required className="mc-input mt-1 w-full" value={line.sourceId} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, sourceId: event.target.value } : item))} /></label>}
          {(line.category === 'ROOM' || line.category === 'PROCEDURE' || line.category === 'OTHER') && <><label className="block text-xs font-semibold">Description<input required maxLength={250} className="mc-input mt-1 w-full" value={line.description} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} /></label><label className="block text-xs font-semibold">Unit amount<input required type="number" min="0" step="0.01" className="mc-input mt-1 w-full" value={line.unitPrice} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, unitPrice: event.target.value } : item))} /></label></>}
          <label className="block text-xs font-semibold">Quantity<input required type="number" min="0.001" step="0.001" className="mc-input mt-1 w-full" value={line.quantity} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} /></label>
          {line.category === 'CONSULTATION' && <label className="block text-xs font-semibold">Description (optional)<input maxLength={250} className="mc-input mt-1 w-full" value={line.description} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} /></label>}
        </fieldset>)}</div>
        <button type="button" className="mc-btn-secondary rounded-xl px-3 py-2 text-xs" onClick={() => setLines((current) => [...current, { category: 'OTHER', description: '', quantity: '1', unitPrice: '', sourceId: '' }])}>Add line item</button>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="mc-btn-secondary rounded-xl px-4 py-2 text-xs" onClick={onClose}>Cancel</button><button type="submit" disabled={saving} className="mc-btn-primary rounded-xl px-4 py-2 text-xs disabled:opacity-50">{saving ? 'Saving…' : draftInvoice ? 'Add Items' : 'Create Draft'}</button></div>
      </form>
    </ModalDialog>
  );
}
