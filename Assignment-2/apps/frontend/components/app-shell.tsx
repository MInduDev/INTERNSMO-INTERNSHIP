'use client';

import React, { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { io } from 'socket.io-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BedDouble,
  Bell,
  Building2,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileText,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Pill,
  Receipt,
  Search,
  Stethoscope,
  TestTube2,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, getAccessToken } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { fullName, getInitials } from '@/lib/format';
import { getHomeRouteForRole, NavItem, ROLE_LABELS, ROLE_NAVIGATION } from '@/lib/roles';
import type { UserRole } from '@/lib/types';
import { useUiStore } from '@/lib/ui-store';
import { LoadingState, MedCoreLogo } from './ui';

function NavIcon({ icon }: { icon: NavItem['icon'] }) {
  const cls = 'h-4 w-4 shrink-0';
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard className={cls} />;
    case 'hospitals':
      return <Building2 className={cls} />;
    case 'onboard':
      return <Activity className={cls} />;
    case 'departments':
      return <ClipboardList className={cls} />;
    case 'staff':
      return <Users className={cls} />;
    case 'doctors':
      return <Stethoscope className={cls} />;
    case 'beds':
      return <BedDouble className={cls} />;
    case 'billing':
      return <Receipt className={cls} />;
    case 'appointments':
      return <Calendar className={cls} />;
    case 'calendar':
      return <CalendarPlus className={cls} />;
    case 'patients':
      return <UserCheck className={cls} />;
    case 'records':
      return <FileText className={cls} />;
    case 'prescriptions':
      return <Pill className={cls} />;
    case 'lab':
      return <FlaskConical className={cls} />;
    case 'approvals':
      return <CheckCircle2 className={cls} />;
    case 'catalogue':
      return <TestTube2 className={cls} />;
    case 'inventory':
      return <Package className={cls} />;
    case 'batches':
      return <ClipboardList className={cls} />;
    case 'alerts':
      return <AlertTriangle className={cls} />;
    case 'dispense':
      return <Pill className={cls} />;
    case 'payments':
      return <CreditCard className={cls} />;
    case 'notifications':
      return <Bell className={cls} />;
    case 'profile':
      return <UserCog className={cls} />;
    case 'sample':
      return <TestTube2 className={cls} />;
    default:
      return <LayoutDashboard className={cls} />;
  }
}

export function AppShell({
  allowedRoles,
  children,
}: {
  allowedRoles: readonly UserRole[];
  children: React.ReactNode;
}) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const drawerOpen = useUiStore((state) => state.navigationDrawerOpen);
  const setDrawerOpen = useUiStore((state) => state.setNavigationDrawerOpen);
  const quickNavQuery = useUiStore((state) => state.quickNavigationQuery);
  const setQuickNavQuery = useUiStore((state) => state.setQuickNavigationQuery);
  const queryClient = useQueryClient();
  const roleAllowed = user !== null && allowedRoles.includes(user.role);
  const unreadQuery = useQuery({
    queryKey: ['notification-unread-count', user?.id],
    queryFn: () => apiRequest<{ unreadCount: number }>('/notifications/me/unread-count'),
    enabled: Boolean(user && roleAllowed),
  });
  const unreadCount = unreadQuery.data?.unreadCount ?? 0;
  const redirectTo = loading
    ? null
    : !user
      ? '/login'
      : !roleAllowed
        ? getHomeRouteForRole(user.role)
        : null;

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  useEffect(() => {
    if (!user || !roleAllowed) return;

    const refreshUnread = () => {
      void queryClient.invalidateQueries({ queryKey: ['notification-unread-count', user.id] });
      window.dispatchEvent(new Event('medcore:notification'));
    };

    const token = getAccessToken();
    const socket = token
      ? io('/notifications', {
          auth: (callback) => callback({ token: getAccessToken() }),
          withCredentials: true,
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: 8,
          reconnectionDelay: 1_000,
          reconnectionDelayMax: 30_000,
          randomizationFactor: 0.5,
        })
      : null;

    if (socket) {
      let connectedBefore = false;
      socket.on('connect', () => {
        if (connectedBefore) {
          refreshUnread();
        }
        connectedBefore = true;
      });
      socket.on('notification', () => {
        refreshUnread();
      });
      socket.on('connect_error', () => {
        // Let the normal authenticated API client refresh an expired access token;
        // the next Socket.IO handshake reads the refreshed token from storage.
        void apiRequest('/auth/me').catch(() => undefined);
      });
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshUnread();
        if (socket && !socket.connected) socket.connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [user?.id, user?.hospitalId, user?.role, roleAllowed, queryClient]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const navItems = useMemo(() => {
    if (!user) return [];
    return ROLE_NAVIGATION[user.role] ?? [];
  }, [user]);
  const normalizedPathname = pathname.replace(/\/$/, '') || '/';
  const activeNavHref = navItems
    .filter((item) => normalizedPathname === item.href || normalizedPathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const filteredQuickNav = useMemo(() => {
    const q = quickNavQuery.trim().toLowerCase();
    if (!q) return [];
    return navItems.filter((item) => item.label.toLowerCase().includes(q));
  }, [navItems, quickNavQuery]);

  if (loading) {
    return (
      <div className="mc-canvas-bg min-h-screen p-6">
        <LoadingState label="Verifying your session..." />
      </div>
    );
  }

  if (!user || !roleAllowed) {
    return (
      <div className="mc-canvas-bg min-h-screen p-6">
        <LoadingState label="Redirecting to your workspace..." />
      </div>
    );
  }

  const notificationsHref = user.role === 'PATIENT' ? '/portal/notifications' : '/notifications';
  const profileHref = user.role === 'PATIENT' ? '/portal/profile' : '/profile';

  const handleSignOut = async () => {
    await logout();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col px-1 py-4 text-[#cfdcf5] lg:px-3">
      <div className="mb-5 flex items-center justify-between px-1 lg:px-2">
        <Link href={getHomeRouteForRole(user.role)} aria-label="MedCore HMS home" className="focus:outline-none">
          <MedCoreLogo light compact />
        </Link>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-[#9db3dc] hover:bg-white/10 hover:text-white md:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 space-y-1.5 overflow-y-auto pr-1">
        {navItems.map((item) => {
          const isActive = item.href === activeNavHref;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={`flex items-center justify-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition md:gap-0 md:px-0 lg:justify-start lg:gap-3 lg:px-3.5 ${
                isActive
                  ? 'mc-nav-active text-white font-semibold'
                  : 'mc-nav-link text-[#b7c8ea] hover:bg-white/10 hover:text-white'
              }`}
              title={item.label}
            >
              <NavIcon icon={item.icon} />
              <span className="inline truncate md:hidden lg:inline">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="mt-4 border-t border-[#1f3a70] pt-3">
        <Link
          href={profileHref}
          className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-white/10"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-xs font-bold text-white shadow">
            {getInitials(user.firstName, user.lastName)}
          </span>
          <div className="min-w-0 flex-1 md:hidden lg:block">
            <p className="truncate text-sm font-semibold text-white">{fullName(user)}</p>
            <p className="truncate text-xs text-[#9db3dc]">{ROLE_LABELS[user.role]}</p>
          </div>
        </Link>

        <button
          type="button"
          onClick={handleSignOut}
          className="mt-1.5 flex w-full items-center justify-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#b7c8ea] hover:bg-white/10 hover:text-white md:px-0 lg:justify-start lg:px-3.5"
        >
          <LogOut className="h-4 w-4" />
          <span className="inline md:hidden lg:inline">Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="mc-canvas-bg min-h-screen md:flex">
      <a href="#main-content" className="mc-skip-link">
        Skip to main content
      </a>

      {/* Desktop persistent sidebar */}
      <aside className="mc-sidebar hidden w-[72px] shrink-0 md:sticky md:top-0 md:block md:h-screen lg:w-[236px]">
        {sidebarContent}
      </aside>

      {/* Mobile / Tablet drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-[#062B50]/60"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="mc-sidebar relative z-10 h-full w-[256px] max-w-[80vw] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#E1EAF3] bg-white/95 backdrop-blur-sm">
          <div className="flex h-14 w-full items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                className="rounded-lg border border-[#E1EAF3] bg-white p-2 text-[#172B45] hover:bg-[#F1F6FC] md:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Quick module jumper (honest role-navigation filter) */}
              <div className="relative hidden w-full max-w-sm sm:block">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={quickNavQuery}
                  onChange={(e) => setQuickNavQuery(e.target.value)}
                  placeholder="Jump to module..."
                  aria-label="Jump to workspace module"
                  className="w-full rounded-xl border border-[#E1EAF3] bg-[#F1F6FC] py-2 pl-10 pr-3.5 text-sm text-[#172B45] placeholder:text-[#8fa0c0] focus:border-[#1266B1] focus:bg-white focus:outline-none"
                />
                {filteredQuickNav.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-xl border border-[#E1EAF3] bg-white p-2 shadow-xl">
                    {filteredQuickNav.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setQuickNavQuery('')}
                        className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#172B45] hover:bg-[#F1F6FC]"
                      >
                        <NavIcon icon={item.icon} />
                        <span>{item.label}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Link
                href={notificationsHref}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#E1EAF3] bg-white text-[#172B45] hover:bg-[#F1F6FC]"
              >
                <Bell className="h-4.5 w-4.5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-[#DC5555] px-1 text-[11px] font-bold text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </Link>

              <Link
                href={profileHref}
                className="flex items-center gap-2.5 rounded-full border border-[#E1EAF3] bg-white py-1.5 pl-1.5 pr-3.5 hover:bg-[#F1F6FC]"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#3185D5] to-[#1266B1] text-xs font-bold text-white shadow">
                  {getInitials(user.firstName, user.lastName)}
                </span>
                <span className="hidden text-sm font-semibold text-[#172B45] sm:inline">
                  {fullName(user)}
                </span>
              </Link>
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="w-full min-w-0 flex-1 overflow-x-hidden p-4 sm:p-6 focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
