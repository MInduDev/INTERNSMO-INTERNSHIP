'use client';

import React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isRegister = pathname === '/register';

  return (
    <main className="mc-auth-layout min-h-screen lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="mc-auth-brand relative flex min-w-0 min-h-[230px] flex-col items-center overflow-hidden px-6 py-8 text-center sm:px-10 lg:min-h-screen lg:px-12 lg:py-10 xl:px-16" aria-label="MedCore healthcare platform">
        <Image
          src="/assets/login-building-image.png"
          alt=""
          fill
          priority
          sizes="(min-width: 1280px) 42vw, 100vw"
          className="object-cover object-center"
          aria-hidden="true"
        />
        <Link href="/login" className="relative z-10 flex w-fit flex-col items-center gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4">
          <Image src="/assets/medcore-auth-logo.png" alt="MedCore HMS" width={600} height={400} priority className="h-[132px] w-[198px] object-contain" />
        </Link>

        <div className="relative z-10 mt-4 max-w-sm text-center [text-shadow:0_1px_4px_rgba(255,255,255,0.8)]">
          <h2 className="text-base font-semibold tracking-tight text-[#082F57]">
            Smart. Connected. Healthcare.
          </h2>
          <p className="mx-auto mt-2 max-w-xs text-sm font-semibold leading-6 text-[#082F57]">
            Comprehensive Hospital Management Platform for a Healthier Tomorrow.
          </p>
        </div>

      </section>

      <section className="mc-auth-workspace flex min-w-0 min-h-[calc(100vh-230px)] items-center justify-center px-4 py-8 sm:px-8 lg:min-h-screen lg:px-6 xl:px-10">
        <div className="mc-auth-card w-full max-w-[500px] rounded-2xl border border-[#E1EAF3] bg-white px-5 py-6 shadow-[0_14px_40px_rgba(8,47,87,0.08)] sm:px-9 sm:py-9">
          <div className="mb-5 flex items-center justify-center gap-2">
            <Image src="/assets/medcore-auth-logo.png" alt="MedCore HMS" width={600} height={400} priority className="h-16 w-24 object-contain" />
          </div>
          <div className="mb-5 text-center">
            <h1 className="text-2xl font-bold tracking-tight text-[#172B45]">{title}</h1>
            <p className="mt-1.5 text-sm text-[#64748B]">{subtitle}</p>
          </div>

          <nav aria-label="Account access" className="mb-6 grid grid-cols-2 border-b border-[#E1EAF3]">
            <Link href="/login" aria-current={!isRegister ? 'page' : undefined} className={`border-b-2 px-3 py-3 text-center text-sm font-semibold transition-colors ${!isRegister ? 'border-[#1266B1] text-[#082F57]' : 'border-transparent text-[#64748B] hover:text-[#172B45]'}`}>
              Sign In
            </Link>
            <Link href="/register" aria-current={isRegister ? 'page' : undefined} className={`border-b-2 px-3 py-3 text-center text-sm font-semibold transition-colors ${isRegister ? 'border-[#1266B1] text-[#082F57]' : 'border-transparent text-[#64748B] hover:text-[#172B45]'}`}>
              Register
            </Link>
          </nav>

          {children}

          <div className="mt-7 flex items-center justify-center gap-2 text-center text-xs text-[#64748B]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#1266B1]" aria-hidden="true" />
            <span>Secure sign-in · Tenant-isolated workspace · MedCore HMS</span>
          </div>
        </div>
      </section>
    </main>
  );
}
