'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Paperclip, Download, FileText, Activity } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, ModalDialog, PaginationBar, StatusBadge, TableColumn } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatDateTime } from '@/lib/format';
import type { MedicalRecordItem } from '@/lib/types';

export default function PatientMedicalRecordsPage() {
  const { showToast } = useAuth();
  const [records, setRecords] = useState<MedicalRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedRecord, setSelectedRecord] = useState<MedicalRecordItem | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 20;

  const loadData = useCallback(async (nextPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ items: MedicalRecordItem[]; total: number }>(`/medical-records/patient/mine?page=${nextPage}&pageSize=${pageSize}`);
      setRecords(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load medical records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleDownloadAttachment(recordId: string, attachmentId: string, filename: string) {
    try {
      const { blob } = await apiDownloadBlob(`/medical-records/${recordId}/attachments/${attachmentId}`);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  }

  const columns: TableColumn<MedicalRecordItem>[] = [
    {
      key: 'date',
      header: 'Visit Date',
      render: (r) => <span className="font-medium text-[#172B45]">{formatDate(r.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Encounter Status',
      render: (r) => <StatusBadge status={r.appointmentStatus} />,
    },
    {
      key: 'entries',
      header: 'Clinical Documentation',
      render: (r) => <span className="text-xs text-[#64748B]">{r.entries?.length ?? 0} recorded items</span>,
    },
    {
      key: 'attachments',
      header: 'Scans & Attachments',
      render: (r) => <span className="text-xs text-[#64748B]">{r.attachments?.length ?? 0} files</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <button
          onClick={() => setSelectedRecord(r)}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#1266B1] hover:bg-[#f1f5f9]"
        >
          <Eye className="h-3.5 w-3.5" /> View Record
        </button>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">My Medical Records</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Clinical notes, vital measurements, and consultation history</p>
        </div>

        {loading && <LoadingState label="Retrieving your health records..." />}
        {!loading && error && <ErrorState message={error} onRetry={() => void loadData(page)} />}

        {!loading && !error && (
          <DashboardCard title={`Medical Records (${total})`}>
            <DataTable
              columns={columns}
              rows={records}
              rowKey={(r) => r.id}
              emptyTitle="No health records on file"
              emptyDescription="Your medical records will be archived here after your clinical visits."
            />
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={(nextPage) => { setPage(nextPage); void loadData(nextPage); }} />
          </DashboardCard>
        )}

        {selectedRecord && (
          <ModalDialog
            open={Boolean(selectedRecord)}
            title={`Clinical Encounter Summary (${formatDate(selectedRecord.createdAt)})`}
            onClose={() => setSelectedRecord(null)}
          >
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">Encounter Entries</h4>
                {selectedRecord.entries && selectedRecord.entries.length > 0 ? (
                  <div className="mt-2 space-y-3">
                    {selectedRecord.entries.map((entry) => (
                      <div key={entry.id} className="rounded-xl border border-[#E1EAF3] bg-[#fafcff] p-3 text-xs">
                        <div className="flex items-center justify-between pb-1.5 border-b border-[#E1EAF3]">
                          <span className="font-bold text-[#1266B1]">{entry.entryType}</span>
                          <span className="text-[11px] text-[#64748B]">{formatDateTime(entry.capturedAt)}</span>
                        </div>
                        <pre className="mt-2 overflow-x-auto rounded bg-white p-2 font-mono text-[11px] text-[#64748B] border border-[#E1EAF3]">
                          {JSON.stringify(entry.currentPayload ?? entry.payload, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-[#64748B]">No entries recorded for this visit.</p>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">Attached Scans &amp; Documents</h4>
                {selectedRecord.attachments && selectedRecord.attachments.length > 0 ? (
                  <div className="mt-2 divide-y divide-[#E1EAF3] rounded-xl border border-[#E1EAF3] bg-white p-2">
                    {selectedRecord.attachments.map((att) => (
                      <div key={att.id} className="flex items-center justify-between py-2 px-1">
                        <div className="flex items-center gap-2">
                          <Paperclip className="h-4 w-4 text-[#64748B]" />
                          <div>
                            <p className="text-xs font-semibold text-[#172B45]">{att.originalFileName}</p>
                            <p className="text-[11px] text-[#64748B]">{(att.byteSize / 1024).toFixed(1)} KB</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadAttachment(selectedRecord.id, att.id, att.originalFileName)}
                          className="flex items-center gap-1 rounded-lg border border-[#E1EAF3] bg-white px-2.5 py-1 text-xs font-semibold text-[#1266B1] hover:bg-[#F1F6FC]"
                        >
                          <Download className="h-3.5 w-3.5" /> Download
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-[#64748B]">No documents attached to this encounter.</p>
                )}
              </div>
            </div>
          </ModalDialog>
        )}
      </div>
    </AppShell>
  );
}
