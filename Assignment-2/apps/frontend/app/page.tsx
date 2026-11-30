'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { getHomeRouteForRole } from '@/lib/roles';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (user) {
      router.replace(getHomeRouteForRole(user.role));
    } else {
      router.replace('/login');
    }
  }, [user, loading, router]);

  return (
    <div className="mc-canvas-bg flex min-h-screen items-center justify-center p-6">
      <div className="mc-card flex items-center gap-3 px-6 py-4 text-sm font-medium text-[#172B45]">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1266B1] border-t-transparent" />
        Loading MedCore HMS...
      </div>
    </div>
  );
}
