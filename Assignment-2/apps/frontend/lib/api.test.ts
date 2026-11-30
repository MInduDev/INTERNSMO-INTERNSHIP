import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken, getCsrfToken, refreshAccessToken, setAccessToken, setCsrfToken } from './api';

describe('refresh CSRF token handling', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.document.cookie = 'medcore_csrf=; Max-Age=0; Path=/';
    setAccessToken(null);
    setCsrfToken(null);
    vi.restoreAllMocks();
  });

  it('sends the stored CSRF token and saves the token returned with the rotated session', async () => {
    setCsrfToken('csrf-before-rotation');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { accessToken: 'access-after-refresh', csrfToken: 'csrf-after-refresh' },
        message: 'ok',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(refreshAccessToken()).resolves.toBe('access-after-refresh');

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/refresh', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-before-rotation' },
    }));
    expect(getAccessToken()).toBe('access-after-refresh');
    expect(getCsrfToken()).toBe('csrf-after-refresh');
  });

  it('does not send an absent token and clears stale session tokens after rejection', async () => {
    setAccessToken('stale-access');
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 403 });
    vi.stubGlobal('fetch', fetchMock);

    await expect(refreshAccessToken()).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/refresh', expect.objectContaining({
      headers: { 'Content-Type': 'application/json' },
    }));
    expect(getAccessToken()).toBeNull();
    expect(getCsrfToken()).toBeNull();
  });

  it('recovers the CSRF token from the same-origin cookie in a new tab', async () => {
    window.document.cookie = 'medcore_csrf=csrf-from-cookie; Path=/; SameSite=Strict';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { accessToken: 'access-from-cookie', csrfToken: 'csrf-from-cookie' },
        message: 'ok',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(refreshAccessToken()).resolves.toBe('access-from-cookie');

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/refresh', expect.objectContaining({
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-from-cookie' },
    }));
  });
});
