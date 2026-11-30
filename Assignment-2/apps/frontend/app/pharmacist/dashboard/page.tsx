'use client';

import React, { useEffect, useState } from 'react';
import { Package, AlertTriangle, Clock } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, DataTable, ErrorState, LoadingState, StatCard, StatusBadge, TableColumn } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { MedicineItem } from '@/lib/types';

export default function PharmacistDashboardPage() {
  const { user } = useAuth();
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [activeMedicineTotal, setActiveMedicineTotal] = useState(0);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [expiryAlertCount, setExpiryAlertCount] = useState(0);
  const [dispensingCount, setDispensingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [medicineRes, lowStockRes, expiryRes, prescriptionRes] = await Promise.all([
        apiRequest<{ items: MedicineItem[]; total: number }>('/pharmacy/medicines?page=1&pageSize=10'),
        apiRequest<MedicineItem[]>('/pharmacy/low-stock'),
        apiRequest<unknown[]>('/pharmacy/expiry-alerts?days=30'),
        apiRequest<{ items: unknown[]; total: number }>('/prescriptions?page=1&pageSize=100'),
      ]);
      setMedicines(medicineRes.items ?? []);
      setActiveMedicineTotal(medicineRes.total ?? 0);
      setLowStockCount(Array.isArray(lowStockRes) ? lowStockRes.length : 0);
      setExpiryAlertCount(Array.isArray(expiryRes) ? expiryRes.length : 0);
      setDispensingCount(prescriptionRes.total ?? prescriptionRes.items?.length ?? 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load pharmacy dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const workloadData = [
    { category: 'Low stock', count: lowStockCount },
    { category: 'Near expiry', count: expiryAlertCount },
    { category: 'Prescriptions', count: dispensingCount },
  ];

  const columns: TableColumn<MedicineItem>[] = [
    {
      key: 'name',
      header: 'Medicine / Formulation',
      render: (m) => (
        <div>
          <p className="font-medium text-[#172B45]">{m.name}</p>
          <p className="text-[11px] text-[#64748B]">{m.strength || 'Standard'} · {m.form}</p>
        </div>
      ),
    },
    {
      key: 'unit',
      header: 'Dispense Unit',
      render: (m) => <span className="text-xs">{m.stockUnit}</span>,
    },
    {
      key: 'reorder',
      header: 'Reorder Level',
      render: (m) => <span className="text-xs font-semibold">{m.reorderLevel}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusBadge status={m.isActive ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (m) => (
        <Link href={`/pharmacist/inventory`} className="text-xs font-semibold text-[#1266B1] hover:underline">
          Manage →
        </Link>
      ),
    },
  ];

  return (
    <AppShell allowedRoles={['PHARMACIST']}>
      <div className="space-y-5">
        {/* Welcome Hero */}
        <div className="mc-hero-banner overflow-hidden rounded-2xl px-6 py-5 text-white">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm opacity-90">Pharmacy &amp; Dispensary Operations,</p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">Pharmacist {user?.firstName} {user?.lastName}</h1>
              <p className="mt-1 text-xs opacity-80">Batch Expiry Tracking, Dispensing &amp; Stock Control</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href="/pharmacist/inventory"
                className="rounded-xl bg-white/90 px-4 py-2 text-xs font-bold text-[#082F57] hover:bg-white"
              >
                + Add Medicine
              </Link>
              <Link
                href="/pharmacist/batches"
                className="rounded-xl bg-white/20 px-4 py-2 text-xs font-bold text-white backdrop-blur-sm hover:bg-white/30"
              >
                Stock Batches
              </Link>
            </div>
          </div>
        </div>

        {loading && <LoadingState label="Loading pharmacy operations..." />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Active Formulations" value={activeMedicineTotal} icon={<Package className="h-5 w-5" />} tone="blue" />
              <StatCard label="Low Stock / Expiry Alerts" value={`${lowStockCount} / ${expiryAlertCount}`} icon={<AlertTriangle className="h-5 w-5" />} tone="amber" />
              <StatCard label="Prescriptions in Queue" value={dispensingCount} icon={<Clock className="h-5 w-5" />} tone="navy" />
            </div>

            <DashboardCard title="Pharmacy Workload" subtitle="Current low-stock batches, near-expiry batches and total prescription queue">
              <div className="h-48 w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={workloadData}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="category" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#1266B1" /></BarChart></ResponsiveContainer></div>
            </DashboardCard>

            <DashboardCard
              title="Recent Medicine Formulations"
              subtitle="Hospital pharmaceutical inventory"
              action={
                <Link href="/pharmacist/inventory" className="text-xs font-semibold text-[#1266B1] hover:underline">
                  View full catalogue →
                </Link>
              }
            >
              <DataTable
                columns={columns}
                rows={medicines}
                rowKey={(m) => m.id}
                emptyTitle="No medicine items found"
              />
            </DashboardCard>
          </>
        )}
      </div>
    </AppShell>
  );
}
