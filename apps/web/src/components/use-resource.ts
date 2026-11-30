'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const RETRY_MS = 5_000;

export interface Resource<T> {
  readonly data: T | undefined;
  readonly error: unknown;
  readonly reload: () => void;
}

/**
 * Loads something and keeps it current by polling (docs/API_DESIGN.md §3).
 * `key` names what is loaded: when it changes, the old answer is discarded.
 */
export function useResource<T>(
  key: string,
  load: () => Promise<T>,
  pollMs?: (data: T) => number | undefined,
): Resource<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown }>({ key });
  const [version, setVersion] = useState(0);
  const latest = useRef({ load, pollMs });
  useEffect(() => {
    latest.current = { load, pollMs };
  });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      let delay: number | undefined;
      try {
        const data = await latest.current.load();
        if (stopped) return;
        setState({ key, data });
        delay = latest.current.pollMs?.(data);
      } catch (error) {
        if (stopped) return;
        // What was already shown stays, with the error above it.
        setState((previous) => ({
          ...(previous.key === key ? previous : { key }),
          error,
        }));
        delay = latest.current.pollMs ? RETRY_MS : undefined;
      }
      if (delay !== undefined) timer = setTimeout(() => void run(), delay);
    };
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, version]);

  const reload = useCallback(() => {
    setVersion((current) => current + 1);
  }, []);
  const current = state.key === key ? state : { key };
  return { data: current.data, error: current.error, reload };
}

/** Runs one change at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const running = useRef(false);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (thrown) {
      setError(thrown);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, error, run };
}
