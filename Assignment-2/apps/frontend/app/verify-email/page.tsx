'use client';

import React, { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiRequest } from '@/lib/api';
import { AuthShell } from '@/components/auth-shell';

function VerifyEmailForm() {
  const params = useSearchParams();
  const email = params.get('email') ?? '';
  const hospitalSlug = params.get('slug') ?? '';
  const router = useRouter();

  const [otp, setOtp] = useState('');
  const [slug, setSlug] = useState(hospitalSlug);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [resent, setResent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !slug.trim()) {
      setError('Registration email and hospital ID are required to verify this account.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/verify-email', {
        method: 'POST',
        body: { hospitalSlug: slug.trim(), email: email.trim(), otp: otp.trim() },
      });
      router.push('/login?verified=1');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Invalid OTP. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    setError('');
    if (!email.trim() || !slug.trim()) {
      setError('Registration email and hospital ID are required to resend a code.');
      return;
    }
    setResending(true);
    setResent(false);
    try {
      await apiRequest('/auth/resend-verification', {
        method: 'POST',
        body: { hospitalSlug: slug.trim(), email: email.trim() },
      });
      setResent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to resend verification code.');
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthShell title="Verify Your Email" subtitle={`We sent a 6-digit code to ${email || 'your email'}`}>
      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">
          {error}
        </div>
      )}
      {resent && (
        <div className="mb-4 rounded-xl border border-[#bbf7d0] bg-[#E7F6EF] px-4 py-3 text-xs font-medium text-[#20A36B]">
          Verification code resent to {email}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="slug" className="mb-1 block text-xs font-semibold text-[#64748B]">
            Hospital ID <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="slug"
            required
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="e.g. general-hospital"
            className="mc-input w-full text-sm"
          />
        </div>
        <div>
          <label htmlFor="otp" className="mb-1 block text-xs font-semibold text-[#64748B]">
            6-Digit Code <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="otp"
            required
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
            placeholder="123456"
            className="mc-input w-full text-center text-2xl font-bold tracking-[0.4em]"
          />
        </div>
        <button type="submit" disabled={busy || otp.length !== 6 || !email.trim() || !slug.trim()} className="mc-btn-primary w-full py-2.5 text-sm disabled:opacity-50">
          {busy ? 'Verifying…' : 'Verify Email'}
        </button>
      </form>
      <div className="mt-4 flex items-center justify-between gap-3 text-xs text-[#64748B]">
        <button
          type="button"
          onClick={handleResend}
          disabled={resending || !email.trim() || !slug.trim()}
          className="font-medium text-[#1266B1] hover:underline disabled:opacity-50"
        >
          {resending ? 'Sending…' : 'Resend code'}
        </button>
        <Link href="/login" className="font-medium text-[#64748B] hover:text-[#172B45]">Back to login</Link>
      </div>
    </AuthShell>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F1F6FC]" />}>
      <VerifyEmailForm />
    </Suspense>
  );
}
