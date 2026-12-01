import {
  ApiRequestError,
  createApiClient,
  type ApiClient,
  type AuthResult,
  type User,
} from '@mst/contracts';

export interface StoredSession {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface SessionStore {
  read(): StoredSession | undefined;
  write(session: StoredSession | undefined): void;
}

/** Runs `task` while no other task with the same name runs. */
export type Lock = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/** Within one tab only; browsers also provide a lock shared by all tabs. */
export function memoryLock(): Lock {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(_name: string, task: () => Promise<T>) => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };
}

/**
 * Makes signed-in requests. A refresh token works only once, so renewals run
 * one at a time, and a request that finds the tokens already renewed uses them.
 */
export function createSessionClient(options: {
  baseUrl: string;
  store: SessionStore;
  lock: Lock;
  fetch?: typeof fetch;
}) {
  const { store, lock } = options;
  const api = createApiClient({
    baseUrl: options.baseUrl,
    fetch: options.fetch,
    timeoutMs: 15_000,
    getAccessToken: () => store.read()?.accessToken,
  });

  const unauthorized = (error: unknown) =>
    error instanceof ApiRequestError && error.status === 401;

  function renew(failedToken: string | undefined): Promise<void> {
    return lock('mst-session-renewal', async () => {
      const current = store.read();
      if (!current || current.accessToken !== failedToken) return;
      try {
        const tokens = await api.refresh(current.refreshToken);
        store.write({
          user: current.user,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        });
      } catch (error) {
        // Keep the session through a network failure; drop a refused one.
        if (unauthorized(error)) store.write(undefined);
        throw error;
      }
    });
  }

  const remember = ({ user, tokens }: AuthResult) =>
    store.write({
      user,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });

  return {
    /** For public routes. */
    api,
    /** For signed-in routes: renews an expired access token and retries. */
    async call<T>(request: (api: ApiClient) => Promise<T>): Promise<T> {
      const token = store.read()?.accessToken;
      try {
        return await request(api);
      } catch (error) {
        if (!unauthorized(error)) throw error;
        await renew(token);
        return request(api);
      }
    },
    async signIn(identifier: string, password: string, mfaCode?: string) {
      remember(
        await api.login({
          identifier,
          password,
          ...(mfaCode ? { mfaCode } : {}),
        }),
      );
    },
    async register(input: Parameters<ApiClient['register']>[0]) {
      remember(await api.register(input));
    },
    async signOut() {
      try {
        await api.logout();
      } catch {
        // The local session is removed even when the API cannot be reached.
      }
      store.write(undefined);
    },
  };
}

export type SessionClient = ReturnType<typeof createSessionClient>;
