'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { User, Save, Lock, Shield } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { DashboardCard, ErrorState, LoadingState } from '@/components/ui';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName, getInitials } from '@/lib/format';

interface ProfileData {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  phoneVerified: boolean;
}

export default function PatientProfilePage() {
  const { user, refreshUser, logout, showToast } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileData>({
    firstName: user?.firstName ?? '',
    lastName: user?.lastName ?? '',
    email: user?.email ?? '',
    phone: '',
    phoneVerified: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [phoneOtp, setPhoneOtp] = useState('');
  const [phoneOtpRequested, setPhoneOtpRequested] = useState(false);
  const [phoneError, setPhoneError] = useState('');
  const [requestingPhoneOtp, setRequestingPhoneOtp] = useState(false);
  const [verifyingPhone, setVerifyingPhone] = useState(false);

  useEffect(() => {
    async function loadMe() {
      setLoading(true);
      try {
        const me = await apiRequest<{ email: string; firstName: string; lastName: string; phone?: string | null; phoneVerified?: boolean }>('/auth/me');
        setProfile({
          firstName: me.firstName ?? '',
          lastName: me.lastName ?? '',
          email: me.email ?? '',
          phone: me.phone ?? '',
          phoneVerified: me.phoneVerified ?? false,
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
    setSavingProfile(true);
    try {
      const updated = await apiRequest<Omit<ProfileData, 'phone'> & { phone: string | null }>('/auth/me', {
        method: 'PATCH',
        body: {
          firstName: profile.firstName.trim(),
          lastName: profile.lastName.trim(),
          phone: profile.phone.trim().replace(/[\s()-]/g, '') || null,
        },
      });
      setProfile((current) => ({ ...current, ...updated, phone: updated.phone ?? '' }));
      setPhoneOtpRequested(false);
      setPhoneOtp('');
      showToast('Profile updated successfully.');
      await refreshUser();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function requestPhoneVerification() {
    setPhoneError('');
    const phone = profile.phone.trim().replace(/[\s()-]/g, '');
    if (!phone) {
      setPhoneError('Enter a phone number before requesting a code.');
      return;
    }
    setRequestingPhoneOtp(true);
    try {
      await apiRequest('/auth/phone-otp', { method: 'POST', body: { phone } });
      setPhoneOtpRequested(true);
      showToast('Verification code sent.');
    } catch (err: unknown) {
      setPhoneError(err instanceof Error ? err.message : 'Could not send the verification code.');
    } finally {
      setRequestingPhoneOtp(false);
    }
  }

  async function verifyPhoneNumber() {
    setPhoneError('');
    setVerifyingPhone(true);
    try {
      await apiRequest('/auth/verify-phone', { method: 'POST', body: { otp: phoneOtp } });
      setProfile((current) => ({ ...current, phoneVerified: true }));
      setPhoneOtpRequested(false);
      setPhoneOtp('');
      showToast('Phone number verified.');
      await refreshUser();
    } catch (err: unknown) {
      setPhoneError(err instanceof Error ? err.message : 'Phone verification failed.');
    } finally {
      setVerifyingPhone(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;
    if (!passwordRegex.test(newPassword)) {
      setPwError('Password must be 12–72 characters and include uppercase, lowercase, number, and special character.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      showToast('Password updated. Sign in again with your new password.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await logout();
      router.replace('/login?passwordChanged=1');
    } catch (err: unknown) {
      setPwError(err instanceof Error ? err.message : 'Password update failed.');
    } finally {
      setSavingPassword(false);
    }
  }

  if (loading) {
    return (
      <AppShell allowedRoles={['PATIENT']}>
        <LoadingState label="Loading profile…" />
      </AppShell>
    );
  }

  return (
    <AppShell allowedRoles={['PATIENT']}>
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-lg font-bold text-white shadow-sm">
            {user ? getInitials(user.firstName, user.lastName) : '?'}
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#172B45]">{user ? fullName(user) : 'My Patient Profile'}</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Patient Account · MedCore HMS</p>
          </div>
        </div>

        {error && <div className="rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-xs font-medium text-[#DC5555]">{error}</div>}

        <DashboardCard title="Personal Information" action={<User className="h-4 w-4 text-[#64748B]" />}>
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
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Email Address</label>
              <input disabled className="mc-input w-full cursor-not-allowed bg-[#F1F6FC] text-[#64748B]" value={profile.email} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Phone</label>
              <input
                type="tel"
                className="mc-input w-full"
                value={profile.phone}
                onChange={(e) => {
                  setProfile((p) => ({ ...p, phone: e.target.value, phoneVerified: false }));
                  setPhoneOtpRequested(false);
                  setPhoneOtp('');
                }}
                placeholder="+91 98765 43210"
              />
              <p className={`mt-1 text-xs ${profile.phoneVerified ? 'text-[#20A36B]' : 'text-[#64748B]'}`}>
                {profile.phoneVerified ? 'Phone verified' : 'Phone not verified'}
              </p>
              {phoneError && <p role="alert" className="mt-1 text-xs text-[#DC5555]">{phoneError}</p>}
              {profile.phoneVerified ? null : phoneOtpRequested ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input aria-label="Phone verification code" inputMode="numeric" maxLength={6} className="mc-input w-36" value={phoneOtp} onChange={(e) => setPhoneOtp(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" />
                  <button type="button" disabled={verifyingPhone || phoneOtp.length !== 6} onClick={() => void verifyPhoneNumber()} className="mc-btn-secondary px-3 py-2 text-xs disabled:opacity-50">
                    {verifyingPhone ? 'Verifying…' : 'Verify phone'}
                  </button>
                </div>
              ) : (
                <button type="button" disabled={requestingPhoneOtp || !profile.phone.trim()} onClick={() => void requestPhoneVerification()} className="mt-2 text-xs font-semibold text-[#1266B1] hover:underline disabled:opacity-50">
                  {requestingPhoneOtp ? 'Sending code…' : 'Verify phone number'}
                </button>
              )}
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={savingProfile} className="mc-btn-primary flex items-center gap-2 px-5 py-2 text-xs disabled:opacity-50">
                <Save className="h-3.5 w-3.5" />
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </form>
        </DashboardCard>

        <DashboardCard title="Security &amp; Password" action={<Lock className="h-4 w-4 text-[#64748B]" />}>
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
              <input required type="password" minLength={12} maxLength={72} autoComplete="new-password" className="mc-input w-full" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="12+ characters with upper, lower, number and symbol" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#64748B]">Confirm Password <span className="text-[#DC5555]">*</span></label>
              <input required type="password" className="mc-input w-full" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={savingPassword} className="mc-btn-primary flex items-center gap-2 px-5 py-2 text-xs disabled:opacity-50">
                <Shield className="h-3.5 w-3.5" />
                {savingPassword ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>
        </DashboardCard>
      </div>
    </AppShell>
  );
}
