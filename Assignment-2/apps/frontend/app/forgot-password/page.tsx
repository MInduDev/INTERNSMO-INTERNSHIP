'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '@/lib/api';
import { AuthShell } from '@/components/auth-shell';

export default function ForgotPasswordPage() {
  const [hospitalSlug, setHospitalSlug] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiRequest('/auth/forgot-password', {
        method: 'POST',
        body: { hospitalSlug: hospitalSlug.trim().toLowerCase(), email: email.trim() },
      });
      setSent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send reset link.');
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <AuthShell title="Check Your Inbox" subtitle="A password reset link has been sent">
        <div className="rounded-2xl border border-[#bbf7d0] bg-[#E7F6EF] p-6 text-center text-sm">
          <p className="font-bold text-[#20A36B] text-base">Reset link sent!</p>
          <p className="mt-1.5 text-sm text-[#20A36B]">
            If <strong>{email}</strong> is registered, you will receive a reset link shortly.
          </p>
        </div>
        <p className="mt-6 text-center text-sm text-[#64748B]">
          <Link href="/login" className="font-semibold text-[#1266B1] hover:underline">Back to login</Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Reset Your Password" subtitle="Enter your Hospital ID and email to receive a reset link">
      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-sm font-medium text-[#DC5555]">
          {error}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="hospitalSlug" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Hospital ID <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="hospitalSlug"
            type="text"
            required
            autoComplete="organization"
            value={hospitalSlug}
            onChange={(e) => setHospitalSlug(e.target.value)}
            placeholder="e.g. medcore-browser-test-platform"
            className="mc-input w-full"
          />
        </div>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Email Address <span className="text-[#DC5555]">*</span>
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@hospital.com"
            className="mc-input w-full"
          />
        </div>
        <button type="submit" disabled={busy} className="mc-btn-primary w-full py-3 text-base font-semibold disabled:opacity-50 shadow-md">
          {busy ? 'Sending…' : 'Send Reset Link'}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-[#64748B]">
        <Link href="/login" className="font-semibold text-[#1266B1] hover:underline">Back to login</Link>
      </p>
    </AuthShell>
  );
}
