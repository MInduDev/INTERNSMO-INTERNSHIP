'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle, Copy } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

interface OnboardForm {
  hospitalName: string;
  slug: string;
  timezone: string;
  adminFirstName: string;
  adminLastName: string;
  adminEmail: string;
}

function OnboardField({ label, required: req, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-[#64748B]">
        {label} {req && <span className="text-[#DC5555]">*</span>}
      </label>
      {children}
    </div>
  );
}

export default function OnboardHospitalPage() {
  const { showToast } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [invitation, setInvitation] = useState<{ url: string; adminEmail: string; expiresIn: number; emailQueued: boolean } | null>(null);
  const [form, setForm] = useState<OnboardForm>({
    hospitalName: '',
    slug: '',
    timezone: 'Asia/Kolkata',
    adminFirstName: '',
    adminLastName: '',
    adminEmail: '',
  });

  function set(key: keyof OnboardForm, value: string) {
    if (key === 'slug') setSlugEdited(true);
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'hospitalName' && !slugEdited) {
        next.slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      }
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const slug = form.slug.trim() || form.hospitalName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const result = await apiRequest<{ invitationToken: string; invitationExpiresIn: number; invitationEmailQueued: boolean }>('/hospitals', {
        method: 'POST',
        body: {
          name: form.hospitalName.trim(),
          slug,
          timezone: form.timezone.trim(),
          adminEmail: form.adminEmail.trim(),
          adminFirstName: form.adminFirstName.trim(),
          adminLastName: form.adminLastName.trim(),
        },
      });
      setInvitation({
        url: `${window.location.origin}/accept-invitation?token=${encodeURIComponent(result.invitationToken)}`,
        adminEmail: form.adminEmail.trim(),
        expiresIn: result.invitationExpiresIn,
        emailQueued: result.invitationEmailQueued,
      });
      showToast(result.invitationEmailQueued ? 'Hospital onboarded and setup email queued.' : 'Hospital onboarded; copy the setup link to share manually.', result.invitationEmailQueued ? 'success' : 'error');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to onboard hospital.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell allowedRoles={['SUPER_ADMIN']}>
      <div className="w-full space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B45]">Onboard Hospital</h1>
          <p className="mt-0.5 text-xs text-[#64748B]">Create a new hospital tenant on the MedCore platform</p>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">
            {error}
          </div>
        )}

        {invitation && (
          <div role="status" className="rounded-xl border border-[#B7E4CA] bg-[#E7F6EF] p-4 text-sm">
            <p className="font-semibold text-[#16794A]">Hospital created. {invitation.emailQueued ? `Setup email queued for ${invitation.adminEmail}.` : `Email could not be queued; share this setup link with ${invitation.adminEmail}.`}</p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input readOnly value={invitation.url} className="mc-input min-w-0 flex-1 bg-white text-xs" aria-label="Hospital Admin setup link" />
              <button type="button" onClick={() => void navigator.clipboard.writeText(invitation.url).then(() => showToast('Setup link copied.')).catch(() => showToast('Could not copy link. Copy it manually.', 'error'))} className="mc-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-xs">
                <Copy className="h-4 w-4" /> Copy setup link
              </button>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">Link expires in {Math.floor(invitation.expiresIn / 3600)} hours and can be used once. Keep it private.</p>
            <button type="button" onClick={() => router.push('/super-admin/hospitals')} className="mt-3 text-xs font-semibold text-[#1266B1] hover:underline">Go to hospitals</button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <DashboardCard title="Hospital Details" subtitle="Primary organizational identity and regional timezone">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <OnboardField label="Hospital Name" required>
                <input
                  required
                  className="mc-input w-full"
                  value={form.hospitalName}
                  onChange={(e) => set('hospitalName', e.target.value)}
                  placeholder="Apollo Care Hospital"
                />
              </OnboardField>
              <OnboardField label="Hospital Slug / Tenant Key" required>
                <input
                  required
                  className="mc-input w-full font-mono text-xs"
                  value={form.slug}
                  onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  placeholder="apollo-care"
                />
              </OnboardField>
              <div className="sm:col-span-2">
                <OnboardField label="Operating Timezone" required>
                  <select className="mc-select w-full" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
                    <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+05:30)</option>
                    <option value="Asia/Dubai">Asia/Dubai (GST, UTC+04:00)</option>
                    <option value="UTC">UTC (Coordinated Universal Time)</option>
                    <option value="America/New_York">America/New_York (EST/EDT)</option>
                    <option value="Europe/London">Europe/London (GMT/BST)</option>
                  </select>
                </OnboardField>
              </div>
            </div>
          </DashboardCard>

          <DashboardCard title="Hospital Administrator Account" subtitle="Initial tenant administrator credentials">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <OnboardField label="Admin First Name" required>
                <input
                  required
                  className="mc-input w-full"
                  value={form.adminFirstName}
                  onChange={(e) => set('adminFirstName', e.target.value)}
                  placeholder="Priya"
                />
              </OnboardField>
              <OnboardField label="Admin Last Name" required>
                <input
                  required
                  className="mc-input w-full"
                  value={form.adminLastName}
                  onChange={(e) => set('adminLastName', e.target.value)}
                  placeholder="Sharma"
                />
              </OnboardField>
              <div className="sm:col-span-2">
                <OnboardField label="Admin Work Email" required>
                  <input
                    required
                    type="email"
                    className="mc-input w-full"
                    value={form.adminEmail}
                    onChange={(e) => set('adminEmail', e.target.value)}
                    placeholder="admin@apollocare.org"
                  />
                </OnboardField>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-[#64748B]">
              An invitation token and setup link will be generated for the Hospital Admin to set up their password securely.
            </p>
          </DashboardCard>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="mc-btn-secondary rounded-xl px-5 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="mc-btn-primary flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <CheckCircle className="h-4 w-4" />
              {busy ? 'Onboarding…' : 'Create Hospital Tenant'}
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
