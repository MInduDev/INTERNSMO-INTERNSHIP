'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { getHomeRouteForRole } from '@/lib/roles';
import { AuthShell } from '@/components/auth-shell';
import { GoogleSignInButton } from '@/components/google-sign-in-button';

const loginSchema = z.object({
  hospitalSlug: z.string().trim().min(1, 'Hospital ID is required.'),
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});
type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { login, loginWithGoogle, showToast } = useAuth();
  const router = useRouter();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const { register, handleSubmit, getValues, setValue, formState: { errors } } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { hospitalSlug: '', email: '', password: '' },
  });
  useEffect(() => {
    try {
      const saved = localStorage.getItem('medcore:remembered-login');
      if (!saved) return;
      const values = JSON.parse(saved) as { hospitalSlug?: string; email?: string };
      if (values.hospitalSlug) setValue('hospitalSlug', values.hospitalSlug);
      if (values.email) setValue('email', values.email);
      setRememberMe(Boolean(values.hospitalSlug || values.email));
    } catch {
      localStorage.removeItem('medcore:remembered-login');
    }
  }, [setValue]);

  function rememberLogin(email: string, hospitalSlug: string) {
    if (!rememberMe) {
      localStorage.removeItem('medcore:remembered-login');
      return;
    }
    localStorage.setItem('medcore:remembered-login', JSON.stringify({ email, hospitalSlug }));
  }

  const handleGoogleCredential = async (idToken: string) => {
    setError('');
    const hospitalSlug = getValues('hospitalSlug').trim();
    if (!hospitalSlug) throw new Error('Enter your Hospital ID before using Google sign-in.');
    setBusy(true);
    try {
      const user = await loginWithGoogle({ hospitalSlug: hospitalSlug.trim(), idToken });
      rememberLogin(user.email, hospitalSlug);
      showToast(`Welcome, ${user.firstName}!`);
      router.replace(getHomeRouteForRole(user.role));
    } finally {
      setBusy(false);
    }
  };

  async function submitCredentials(values: LoginValues) {
    setError('');
    setBusy(true);
    try {
      const user = await login(values);
      rememberLogin(values.email, values.hospitalSlug);
      showToast(`Welcome back, ${user.firstName}!`);
      router.replace(getHomeRouteForRole(user.role));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Invalid credentials. Please try again.';
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Welcome Back" subtitle="Sign in to your MedCore HMS workspace">
      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-[#F6CACA] bg-[#FDECEC] px-4 py-3 text-sm font-medium text-[#DC5555]">
          {error}
        </div>
      )}
      <form onSubmit={handleSubmit(submitCredentials)} className="space-y-4">
        <div>
          <label htmlFor="slug" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Hospital ID <span className="text-[#DC5555]">*</span>
          </label>
          <div className="relative">
            <input
              id="slug"
              type="text"
              required
              autoComplete="organization"
              {...register('hospitalSlug')}
              placeholder="e.g. general-hospital"
              className="mc-input mc-input-icon w-full"
            />
            <Building2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
          </div>
          {errors.hospitalSlug && <p role="alert" className="mt-1 text-xs text-[#DC5555]">{errors.hospitalSlug.message}</p>}
        </div>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Email Address <span className="text-[#DC5555]">*</span>
          </label>
          <div className="relative">
            <input
              id="email"
              type="email"
              required
              autoComplete="off"
              {...register('email')}
              placeholder="you@hospital.com"
              className="mc-input mc-input-icon w-full"
            />
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
          </div>
          {errors.email && <p role="alert" className="mt-1 text-xs text-[#DC5555]">{errors.email.message}</p>}
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-[#172B45]">
            Password <span className="text-[#DC5555]">*</span>
          </label>
          <div className="relative">
          <input
            id="password"
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            {...register('password')}
            placeholder="••••••••"
            className="mc-input mc-input-icon w-full pr-11"
          />
          <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setShowPassword((visible) => !visible)}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-[#64748B] hover:text-[#1266B1]"
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            title={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          </button>
          </div>
          {errors.password && <p role="alert" className="mt-1 text-xs text-[#DC5555]">{errors.password.message}</p>}
        </div>
        <div className="flex items-center justify-between gap-3 text-xs">
          <label title="Save your hospital ID and email on this device" className="inline-flex items-center gap-2 text-[#64748B]"><input type="checkbox" checked={rememberMe} onChange={(event) => { setRememberMe(event.target.checked); if (!event.target.checked) localStorage.removeItem('medcore:remembered-login'); }} className="h-4 w-4 rounded border-[#E1EAF3] accent-[#1266B1]" />Remember me</label>
          <Link href="/forgot-password" className="font-semibold text-[#1266B1] hover:underline">Forgot password?</Link>
        </div>
        <button type="submit" disabled={busy} className="mc-btn-primary w-full py-3 text-sm font-semibold disabled:opacity-50">
          {busy ? 'Signing in…' : 'Sign In'}
        </button>
      </form>
      <div className="my-5 flex items-center gap-3 text-xs text-[#64748B]"><span className="h-px flex-1 bg-[#E1EAF3]" /><span>or continue with</span><span className="h-px flex-1 bg-[#E1EAF3]" /></div>
      <GoogleSignInButton onCredential={handleGoogleCredential} onError={setError} />
    </AuthShell>
  );
}
