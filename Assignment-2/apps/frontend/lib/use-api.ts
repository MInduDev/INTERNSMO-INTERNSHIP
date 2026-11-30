'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiClientError } from './api';

export interface UseApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  errorCode: string | null;
  reload: () => Promise<void>;
}

export function useApi<T>(fetcher: () => Promise<T>, deps: unknown[] = []): UseApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    try {
      const result = await fetcher();
      setData(result);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        setErrorCode(err.code);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to load data');
      }
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, error, errorCode, reload: load };
}
