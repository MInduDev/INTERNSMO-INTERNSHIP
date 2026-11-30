'use client';

import React, { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiRequest } from '@/lib/api';
import { AuthShell } from '@/components/auth-shell';

function AcceptInvitationForm() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const router = useRouter();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!passwordRegex.test(password)) {
      setError('Password must be 12-72 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/accept-invitation', {
        method: 'POST',
        body: { token, password },
      });
      router.push('/login?invited=1');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to accept invitation. The link may have expired.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Accept Your Invitation" subtitle="Set your password to activate your MedCore account">
      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">
          {error}
        </div>
      )}
      {!token && (
        <div role="alert" className="mb-4 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">
          Invalid invitation link. Please contact your hospital administrator.
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="password" className="mb-1 block text-xs font-semibold text-[#64748B]">
            New Password <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="mc-input w-full"
          />
        </div>
        <div>
          <label htmlFor="confirm" className="mb-1 block text-xs font-semibold text-[#64748B]">
            Confirm Password <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="confirm"
            type="password"
            required
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="••••••••"
            className="mc-input w-full"
          />
        </div>
        <button type="submit" disabled={busy || !token} className="mc-btn-primary w-full py-2.5 text-sm disabled:opacity-50">
          {busy ? 'Activating…' : 'Activate Account'}
        </button>
      </form>
      <p className="mt-5 text-center text-xs text-[#64748B]">
        Already have an account? <Link href="/login" className="font-semibold text-[#1266B1] hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F1F6FC]" />}>
      <AcceptInvitationForm />
    </Suspense>
  );
}
