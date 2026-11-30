'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, getAccessToken, setAccessToken, setCsrfToken } from './api';
import type { AuthUser } from './types';

interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (input: { hospitalSlug: string; email: string; password: string }) => Promise<AuthUser>;
  loginWithGoogle: (input: { hospitalSlug: string; idToken: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const profile = await apiRequest<AuthUser>('/auth/me');
      setUser(profile);
      return profile;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadSession() {
      const token = getAccessToken();
      if (!token) {
        // Check if an HTTP-only refresh cookie exists on mount only if needed;
        // if no token is stored, call /auth/me which safely returns 401 if unauthenticated
        try {
          const profile = await apiRequest<AuthUser>('/auth/me');
          if (active) setUser(profile);
        } catch {
          if (active) setUser(null);
        } finally {
          if (active) setLoading(false);
        }
        return;
      }

      try {
        const profile = await apiRequest<AuthUser>('/auth/me');
        if (active) setUser(profile);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSession();

    const onExpired = () => {
      setUser(null);
      setAccessToken(null);
      setCsrfToken(null);
    };
    window.addEventListener('medcore:session-expired', onExpired);

    return () => {
      active = false;
      window.removeEventListener('medcore:session-expired', onExpired);
    };
  }, []);

  const login = useCallback(
    async (input: { hospitalSlug: string; email: string; password: string }): Promise<AuthUser> => {
      const result = await apiRequest<{ accessToken: string; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: input,
        skipAuthRefresh: true,
      });
      setAccessToken(result.accessToken);
      setCsrfToken(result.csrfToken);
      const profile = await apiRequest<AuthUser>('/auth/me', { skipAuthRefresh: true });
      setUser(profile);
      return profile;
    },
    [],
  );

  const loginWithGoogle = useCallback(
    async (input: { hospitalSlug: string; idToken: string }): Promise<AuthUser> => {
      const result = await apiRequest<{ accessToken: string; csrfToken: string }>('/auth/google', {
        method: 'POST',
        body: input,
        skipAuthRefresh: true,
      });
      setAccessToken(result.accessToken);
      setCsrfToken(result.csrfToken);
      const profile = await apiRequest<AuthUser>('/auth/me', { skipAuthRefresh: true });
      setUser(profile);
      return profile;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session state even if logout request fails
    } finally {
      setAccessToken(null);
      setCsrfToken(null);
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        loginWithGoogle,
        logout,
        refreshUser,
        showToast,
      }}
    >
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`rounded-xl px-4 py-3 text-sm font-semibold shadow-lg ${
                toast.type === 'error'
                  ? 'bg-[#DC5555] text-white'
                  : toast.type === 'info'
                    ? 'bg-[#082F57] text-white'
                    : 'bg-[#20A36B] text-white'
              }`}
            >
              {toast.message}
            </div>
          ))}
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
