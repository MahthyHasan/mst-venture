'use client';

import { ApiRequestError } from '@mst/contracts';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  createSessionClient,
  memoryLock,
  type Lock,
  type StoredSession,
} from './session-client.js';

const CHANGED = 'mst-storage';

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  window.addEventListener(CHANGED, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(CHANGED, notify);
  };
}

function parse<T>(raw: string | null): T | undefined {
  try {
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeStored(key: string, value: unknown) {
  if (value === undefined) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(CHANGED));
}

/** False while the server renders, true once running in the browser. */
export function useIsBrowser(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/** A value remembered in this browser. */
export function useStored<T>(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key),
    () => null,
  );
  const value = useMemo(() => parse<T>(raw), [raw]);
  const set = useCallback(
    (next: T | undefined | ((current: T | undefined) => T | undefined)) => {
      // Reads the saved value again, so quick changes never overwrite each other.
      const current = parse<T>(localStorage.getItem(key));
      writeStored(
        key,
        typeof next === 'function'
          ? (next as (current: T | undefined) => T | undefined)(current)
          : next,
      );
    },
    [key],
  );
  return [value, set] as const;
}

const browserLock: Lock = (name, task) =>
  navigator.locks.request(name, task) as ReturnType<typeof task>;

/**
 * The sign-in state of one web app. Tokens are kept in browser storage, which
 * suits a demonstration; production should move them to secure cookies.
 */
export function useSession(apiUrl: string, key: string) {
  const [session] = useStored<StoredSession>(key);
  const client = useMemo(
    () =>
      createSessionClient({
        baseUrl: apiUrl,
        store: {
          read: () =>
            typeof window === 'undefined'
              ? undefined
              : parse<StoredSession>(localStorage.getItem(key)),
          write: (next) => writeStored(key, next),
        },
        lock:
          typeof navigator !== 'undefined' && 'locks' in navigator
            ? browserLock
            : memoryLock(),
      }),
    [apiUrl, key],
  );
  return { client, user: session?.user };
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    return error.details?.join('. ') ?? error.message;
  }
  return 'Something went wrong.';
}

/** Loads data, again whenever `key` changes and optionally on a timer. */
export function useLoad<T>(
  key: string,
  load: () => Promise<T>,
  everyMs?: number,
) {
  const [state, setState] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>({ key: '' });
  const [version, setVersion] = useState(0);
  const latest = useRef(load);

  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    let active = true;
    const run = () =>
      latest.current().then(
        (data) => {
          if (active) setState({ key, data });
        },
        (error: unknown) => {
          if (!active) return;
          setState((previous) => ({
            key,
            data: previous.key === key ? previous.data : undefined,
            error: errorMessage(error),
          }));
        },
      );
    void run();
    const timer = everyMs ? setInterval(() => void run(), everyMs) : undefined;
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [key, version, everyMs]);

  const current = state.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: useCallback(() => setVersion((v) => v + 1), []),
  };
}

/** Runs a button action once at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef(false);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, error, run };
}
