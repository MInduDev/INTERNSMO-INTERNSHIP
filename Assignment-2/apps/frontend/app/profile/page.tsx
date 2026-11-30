'use client';

import React, { useEffect, useState } from 'react';
import { Save, User, Lock, Shield } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState } from '@/components/ui';
import { ALL_ROLES, ROLE_LABELS } from '@/lib/roles';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName, getInitials } from '@/lib/format';

interface ProfileData {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export default function ProfilePage() {
  const { user, refreshUser, showToast } = useAuth();
  const [profile, setProfile] = useState<ProfileData>({
    firstName: user?.firstName ?? '',
    lastName: user?.lastName ?? '',
    email: user?.email ?? '',
    phone: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState('');

  useEffect(() => {
    async function loadMe() {
      setLoading(true);
      try {
        const me = await apiRequest<{ email: string; firstName: string; lastName: string; phone?: string }>('/auth/me');
        setProfile({
          firstName: me.firstName ?? '',
          lastName: me.lastName ?? '',
          email: me.email ?? '',
          phone: me.phone ?? '',
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load profile.');
      } finally {
        setLoading(false);
      }
    }
    void loadMe();
  }, []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const rawPhone = profile.phone.trim().replace(/[\s()-]/g, '');
    const phone = !rawPhone
      ? null
      : rawPhone.startsWith('+')
        ? rawPhone
        : /^\d{10}$/.test(rawPhone)
          ? `+91${rawPhone}`
          : /^91\d{10}$/.test(rawPhone)
            ? `+${rawPhone}`
            : /^0\d{10}$/.test(rawPhone)
              ? `+91${rawPhone.slice(1)}`
              : null;
    if (rawPhone && (!phone || !/^\+[1-9]\d{7,14}$/.test(phone))) {
      showToast('Enter the phone number with country code, e.g. +91 98765 43210.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await apiRequest('/auth/me', {
        method: 'PATCH',
        body: {
          firstName: profile.firstName.trim(),
          lastName: profile.lastName.trim(),
          phone,
        },
      });
      showToast('Profile updated successfully.');
      await refreshUser();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    if (!currentPassword) {
      setPwError('Current password is required.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }
    if (!passwordRegex.test(newPassword)) {
      setPwError('New password must be 12-72 characters long and contain uppercase, lowercase, digit, and special character.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      showToast('Password changed successfully. Please keep your credentials secure.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      setPwError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setSavingPassword(false);
    }
  }

  if (loading) return (
    <AppShell allowedRoles={ALL_ROLES}>
      <LoadingState label="Loading profile…" />
    </AppShell>
  );

  return (
    <AppShell allowedRoles={ALL_ROLES}>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-lg font-bold text-white">
            {user ? getInitials(user.firstName, user.lastName) : '?'}
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">{user ? fullName(user) : 'My Profile'}</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">
              {user ? ROLE_LABELS[user.role] : ''} · MedCore HMS
            </p>
          </div>
        </div>

        {error && <div className="rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">{error}</div>}

        {/* Profile Info */}
        <DashboardCard title="Profile Information" action={<User className="h-4 w-4 text-[#64748B]" />}>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">First Name <span className="text-[#DC5555]">*</span></label>
                <input
                  required
                  className="mc-input w-full"
                  value={profile.firstName}
                  onChange={(e) => setProfile((p) => ({ ...p, firstName: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#64748B]">Last Name <span className="text-[#DC5555]">*</span></label>
                <input
                  required
                  className="mc-input w-full"
                  value={profile.lastName}
                  onChange={(e) => setProfile((p) => ({ ...p, lastName: e.target.value }))}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Email</label>
              <input disabled className="mc-input w-full cursor-not-allowed bg-[#F1F6FC] text-[#64748B]" value={profile.email} />
              <p className="mt-1 text-[11px] text-[#64748B]">Email cannot be changed here.</p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Phone</label>
              <input
                type="tel"
                className="mc-input w-full"
                value={profile.phone}
                onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))}
                placeholder="+91 98765 43210"
              />
              <p className="mt-1 text-[11px] text-[#64748B]">Use country code, e.g. +91 98765 43210. A 10-digit Indian number is saved with +91.</p>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={savingProfile} className="mc-btn-primary flex items-center gap-2 px-5 py-2 text-xs disabled:opacity-50">
                <Save className="h-3.5 w-3.5" />
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </form>
        </DashboardCard>

        {/* Password Change */}
        <DashboardCard title="Change Password" action={<Lock className="h-4 w-4 text-[#64748B]" />}>
          {pwError && (
            <div role="alert" className="mb-4 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">
              {pwError}
            </div>
          )}
          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Current Password <span className="text-[#DC5555]">*</span></label>
              <input required type="password" className="mc-input w-full" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">New Password <span className="text-[#DC5555]">*</span></label>
              <input required type="password" minLength={8} className="mc-input w-full" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Confirm New Password <span className="text-[#DC5555]">*</span></label>
              <input required type="password" className="mc-input w-full" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={savingPassword} className="mc-btn-primary flex items-center gap-2 px-5 py-2 text-xs disabled:opacity-50">
                <Shield className="h-3.5 w-3.5" />
                {savingPassword ? 'Updating…' : 'Change Password'}
              </button>
            </div>
          </form>
        </DashboardCard>
      </div>
    </AppShell>
  );
}
