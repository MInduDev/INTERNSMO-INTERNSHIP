'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiRequest } from '@/lib/api';
import { AuthShell } from '@/components/auth-shell';

export default function RegisterPage() {
  const router = useRouter();
  const [hospitals, setHospitals] = useState<Array<{ name: string; slug: string }>>([]);
  const [hospitalsLoading, setHospitalsLoading] = useState(true);
  const [hospitalListError, setHospitalListError] = useState('');
  const [form, setForm] = useState({
    hospitalSlug: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    acceptTerms: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function set(key: string, value: string | boolean) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ items: Array<{ name: string; slug: string }> }>('/auth/registration-hospitals')
      .then((response) => {
        if (!cancelled) setHospitals(response.items ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setHospitalListError(err instanceof Error ? err.message : 'Could not load hospitals. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setHospitalsLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!form.hospitalSlug.trim()) {
      setError('Hospital ID is required.');
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!passwordRegex.test(form.password)) {
      setError('Password must be at least 12 characters and include uppercase, lowercase, digit, and special character.');
      return;
    }
    if (!form.acceptTerms) {
      setError('Please accept the terms to continue.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/register', {
        method: 'POST',
        body: {
          hospitalSlug: form.hospitalSlug.trim(),
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password,
        },
      });
      router.push(`/verify-email?email=${encodeURIComponent(form.email.trim())}&slug=${encodeURIComponent(form.hospitalSlug.trim())}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Create Account" subtitle="Register as a patient on MedCore HMS">
      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-sm font-medium text-[#DC5555]">
          {error}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="hospital-slug" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Hospital <span className="text-[#DC5555]">*</span>
          </label>
          <select
            id="hospital-slug"
            required
            className="mc-select w-full"
            value={form.hospitalSlug}
            onChange={(e) => set('hospitalSlug', e.target.value)}
            disabled={hospitalsLoading || hospitals.length === 0}
          >
            <option value="">{hospitalsLoading ? 'Loading hospitals...' : hospitals.length ? 'Select your hospital...' : 'No hospitals available'}</option>
            {hospitals.map((hospital) => (
              <option key={hospital.slug} value={hospital.slug}>{hospital.name} ({hospital.slug})</option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-[#64748B]">Choose the hospital where you want to register.</p>
          {hospitalListError && <p role="alert" className="mt-1 text-xs text-[#DC5555]">Hospital list unavailable: {hospitalListError}</p>}
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">First Name <span className="text-[#DC5555]">*</span></label>
            <input required className="mc-input w-full" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} placeholder="Rahul" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Last Name <span className="text-[#DC5555]">*</span></label>
            <input required className="mc-input w-full" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} placeholder="Mehta" />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Email <span className="text-[#DC5555]">*</span></label>
          <input required type="email" autoComplete="email" className="mc-input w-full" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="you@email.com" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Phone</label>
          <input type="tel" className="mc-input w-full" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+919876543210" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Password <span className="text-[#DC5555]">*</span></label>
          <input required type="password" autoComplete="new-password" className="mc-input w-full" value={form.password} onChange={(e) => set('password', e.target.value)} placeholder="Min 12 chars with upper, lower, number, symbol" />
          <p className="mt-1 text-[11px] text-[#64748B]">Must be 12+ characters with uppercase, lowercase, number, and special symbol</p>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-[#172B45]">Confirm Password <span className="text-[#DC5555]">*</span></label>
          <input required type="password" autoComplete="new-password" className="mc-input w-full" value={form.confirmPassword} onChange={(e) => set('confirmPassword', e.target.value)} placeholder="••••••••" />
        </div>
        <label className="flex items-start gap-2.5 text-sm text-[#64748B]">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 rounded border-[#E1EAF3] text-[#1266B1]" checked={form.acceptTerms} onChange={(e) => set('acceptTerms', e.target.checked)} />
          <span>I accept the <span className="font-semibold text-[#1266B1]">Terms of Service</span> and <span className="font-semibold text-[#1266B1]">Privacy Policy</span></span>
        </label>
        <button type="submit" disabled={busy || hospitalsLoading || hospitals.length === 0 || Boolean(hospitalListError)} className="mc-btn-primary w-full py-3 text-base font-semibold disabled:opacity-50 shadow-md">
          {busy ? 'Creating account…' : 'Create Account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[#64748B]">
        Already have an account?{' '}
        <Link href="/login" className="font-semibold text-[#1266B1] hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}
