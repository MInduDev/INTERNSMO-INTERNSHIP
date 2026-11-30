'use client';

import React from 'react';
import Image from 'next/image';
import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Info,
  X,
} from 'lucide-react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

/** Shared action control with consistent disabled, focus, and loading-ready behavior. */
export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'mc-btn-primary',
    secondary: 'mc-btn-secondary',
    danger: 'mc-btn-danger',
    ghost: 'rounded-lg px-3 py-2 text-sm font-semibold text-[#1266B1] hover:bg-[#F1F6FC]',
  };
  return <button {...props} type={type} className={`${variants[variant]} disabled:cursor-not-allowed disabled:opacity-50 ${className}`} />;
}

/** Shared labelled text control; native attributes retain browser and screen-reader semantics. */
export function TextInput({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`mc-input ${className}`} />;
}

export function SelectInput({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`mc-select ${className}`}>{children}</select>;
}

export function Alert({
  title,
  children,
  tone = 'info',
}: {
  title?: string;
  children: React.ReactNode;
  tone?: 'info' | 'success' | 'warning' | 'error';
}) {
  const styles = {
    info: 'border-blue-200 bg-blue-50 text-blue-900',
    success: 'border-green-200 bg-green-50 text-green-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-red-200 bg-red-50 text-red-900',
  };
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm ${styles[tone]}`}>
    {title && <p className="font-semibold">{title}</p>}
    <div>{children}</div>
  </div>;
}

/** Simple accessible tab list for small client-side panels; inactive panels are not mounted. */
export function Tabs({
  tabs,
  value,
  onValueChange,
}: {
  tabs: Array<{ value: string; label: string; content: React.ReactNode }>;
  value: string;
  onValueChange: (value: string) => void;
}) {
  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.value === value));
  const activeTab = tabs[activeIndex];
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const next = (activeIndex + direction + tabs.length) % tabs.length;
    onValueChange(tabs[next].value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  return <div>
    <div role="tablist" onKeyDown={handleKeyDown} className="flex flex-wrap gap-1 border-b border-[#E1EAF3]">
      {tabs.map((tab) => <button key={tab.value} id={`tab-${tab.value}`} type="button" role="tab" aria-selected={tab.value === activeTab?.value} aria-controls={`panel-${tab.value}`} tabIndex={tab.value === activeTab?.value ? 0 : -1} onClick={() => onValueChange(tab.value)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${tab.value === activeTab?.value ? 'border-[#1266B1] text-[#1266B1]' : 'border-transparent text-[#64748b]'}`}>
        {tab.label}
      </button>)}
    </div>
    {activeTab && <div role="tabpanel" id={`panel-${activeTab.value}`} aria-labelledby={`tab-${activeTab.value}`} tabIndex={0} className="pt-4">{activeTab.content}</div>}
  </div>;
}

export function Tooltip({ text, children }: { text: string; children: React.ReactNode }) {
  return <span title={text} className="group relative inline-flex">{children}<span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-[#172B45] px-2 py-1 text-xs text-white shadow-lg group-hover:block group-focus-within:block">{text}</span></span>;
}

export function MedCoreMark({ className = '' }: { className?: string }) {
  return (
    <span className={`relative block h-9 w-10 shrink-0 overflow-hidden ${className}`}>
      <Image src="/assets/medcore-logo-icon.png" alt="" fill priority sizes="56px" className="object-contain" />
    </span>
  );
}

export function MedCoreLogo({ light = true, compact = false }: { light?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center">
      <Image
        src={light ? '/assets/medcore-dashboard-logo.png' : '/assets/medcore-auth-logo.png'}
        alt="MedCore HMS"
        width={500}
        height={500}
        priority
        className={`h-10 object-cover object-center ${compact ? 'w-36' : 'w-44'}`}
      />
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  title: string;
  subtitle?: string;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
            {breadcrumbs.map((crumb, index) => (
              <React.Fragment key={crumb.label}>
                {index > 0 && <span aria-hidden="true">/</span>}
                {crumb.href ? (
                  <a href={crumb.href} className="hover:text-[#1266B1]">
                    {crumb.label}
                  </a>
                ) : (
                  <span className="font-semibold text-[#172B45]">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-[#172B45]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm sm:text-base text-[#64748B]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function DashboardCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`mc-card p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold text-[#172B45]">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-[#64748B]">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'blue',
  valueClassName,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ReactNode;
  tone?: 'blue' | 'green' | 'amber' | 'navy';
  valueClassName?: string;
}) {
  const iconColors: Record<'blue' | 'green' | 'amber' | 'navy', string> = {
    blue: 'bg-[#EAF3FC] text-[#1266B1]',
    green: 'bg-[#E7F6EF] text-[#20A36B]',
    amber: 'bg-[#FFF4E2] text-[#E9A23B]',
    navy: 'bg-[#E1EAF3] text-[#082F57]',
  };

  return (
    <div className="mc-card flex items-center gap-4 p-5">
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${iconColors[tone]}`}>
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs sm:text-sm font-semibold uppercase tracking-wider text-[#64748B]">{label}</p>
        <p className={valueClassName ? `mt-0.5 ${valueClassName}` : 'mt-0.5 truncate text-[25px] font-bold tracking-tight text-[#172B45] sm:text-[28px]'}>{value}</p>
        {hint && <p className="mt-0.5 truncate text-xs font-medium text-[#64748B]">{hint}</p>}
      </div>
    </div>
  );
}

type BadgeTone = 'green' | 'amber' | 'red' | 'blue' | 'slate';

const STATUS_TONES: Record<string, BadgeTone> = {
  CONFIRMED: 'green',
  COMPLETED: 'green',
  APPROVED: 'green',
  PAID: 'green',
  SUCCEEDED: 'green',
  ACTIVE: 'green',
  VERIFIED: 'green',
  IN_STOCK: 'green',
  NORMAL: 'green',
  SENT: 'green',
  SIGNED: 'green',
  SAMPLE_COLLECTED: 'blue',
  IN_PROGRESS: 'amber',
  PROCESSING: 'amber',
  PENDING: 'amber',
  DRAFT: 'slate',
  SUBMITTED: 'blue',
  FINALIZED: 'amber',
  INITIATED: 'blue',
  ORDERED: 'blue',
  LOW_STOCK: 'amber',
  EXPIRING: 'amber',
  LOW: 'amber',
  HIGH: 'red',
  ABNORMAL: 'red',
  CANCELLED: 'red',
  NO_SHOW: 'red',
  REJECTED: 'red',
  FAILED: 'red',
  EXPIRED: 'red',
  INACTIVE: 'slate',
  QUARANTINED: 'red',
  UNCLASSIFIED: 'slate',
};

const TONE_CLASSES: Record<BadgeTone, string> = {
  green: 'bg-[#E7F6EF] text-[#20A36B]',
  amber: 'bg-[#FFF4E2] text-[#E9A23B]',
  red: 'bg-[#FDECEC] text-[#DC5555]',
  blue: 'bg-[#EAF3FC] text-[#1266B1]',
  slate: 'bg-[#E1EAF3] text-[#64748B]',
};

export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const normalized = status.toUpperCase().replace(/\s+/g, '_');
  const tone = STATUS_TONES[normalized] ?? 'slate';
  const display = label ?? status.replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${TONE_CLASSES[tone]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {display}
    </span>
  );
}

export interface TableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no matching entries to display.',
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="block w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-[#E1EAF3]">
      <table className="w-full min-w-[540px] border-collapse text-left text-sm">
        <thead>
          <tr className="bg-[#F1F6FC]">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`border-b border-[#E1EAF3] px-4 py-3.5 text-xs font-bold uppercase tracking-wider text-[#64748B] ${col.key === 'actions' ? 'sticky right-0 z-10 bg-[#F1F6FC] shadow-[-8px_0_12px_-12px_rgba(15,23,42,0.5)]' : ''} ${
                  col.align === 'right' ? 'text-right' : 'text-left'
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-[#E1EAF3] last:border-b-0 hover:bg-[#f7faff]">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-4 py-3.5 align-middle text-[#172B45] ${col.key === 'actions' ? 'sticky right-0 z-[1] bg-white shadow-[-8px_0_12px_-12px_rgba(15,23,42,0.5)]' : ''} ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  }`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && page === 1) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-[#64748B]">
      <span>
        Page <strong className="text-[#172B45]">{page}</strong> of{' '}
        <strong className="text-[#172B45]">{totalPages}</strong> ({total} total)
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 rounded-xl border border-[#E1EAF3] bg-white px-3 py-1.5 text-xs font-semibold text-[#172B45] disabled:opacity-45 hover:bg-[#F1F6FC]"
        >
          <ChevronLeft className="h-4 w-4" />
          Previous
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 rounded-xl border border-[#E1EAF3] bg-white px-3 py-1.5 text-xs font-semibold text-[#172B45] disabled:opacity-45 hover:bg-[#F1F6FC]"
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function LoadingState({ label = 'Loading data...' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="mc-card flex flex-col items-center justify-center gap-3 p-10 text-center">
      <span className="h-7 w-7 animate-spin rounded-full border-2 border-[#1266B1] border-t-transparent" />
      <p className="text-sm font-medium text-[#64748B]">{label}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E1EAF3] bg-[#F1F6FC] px-4 py-10 text-center">
      <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF3FC] text-[#1266B1]">
        <Inbox className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-[#172B45]">{title}</p>
      {description && <p className="mt-1 max-w-md text-xs text-[#64748B]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Alert tone="error"><div className="flex items-center gap-2.5"><AlertCircle className="h-4 w-4 shrink-0" /><span className="font-medium">{message}</span></div></Alert>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-[#DC5555] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C44848]"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function UnavailableBanner({
  title,
  reason,
}: {
  title: string;
  reason: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-[#E1EAF3] bg-[#EAF3FC] px-4 py-3 text-xs text-[#1266B1]">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1266B1]" />
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-[#64748B]">{reason}</p>
      </div>
    </div>
  );
}

export function ModalDialog({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#062B50]/50 p-4 backdrop-blur-[1px]" />
        <Dialog.Content className={`fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] ${maxWidth} max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#E1EAF3] bg-white p-5 shadow-2xl focus:outline-none`}>
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#E1EAF3] pb-3">
          <Dialog.Title className="text-base font-bold text-[#172B45]">{title}</Dialog.Title>
          <Dialog.Close asChild>
            <button type="button" aria-label="Close dialog" className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F6FC] hover:text-[#172B45]">
              <X className="h-4 w-4" />
            </button>
          </Dialog.Close>
        </div>
        {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalDialog open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
      <p className="text-sm text-[#64748B]">{message}</p>
      <div className="mt-5 flex justify-end gap-2.5">
        <Button
          variant="secondary"
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-xl px-4 py-2 text-xs"
        >
          Cancel
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded-xl px-4 py-2 text-xs font-semibold text-white"
        >
          {busy ? 'Processing...' : confirmLabel}
        </Button>
      </div>
    </ModalDialog>
  );
}
