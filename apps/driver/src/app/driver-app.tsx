'use client';

import {
  Badge,
  Button,
  Logo,
  SignIn,
  Spinner,
  useIsBrowser,
  useLoad,
  useSession,
  type SessionClient,
} from '@mst/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { CashView } from './cash-view';
import { JobsView } from './jobs-view';
import { MeView, useInstallPrompt } from './me-view';
import { useLocationSharing } from './use-location';
import { overlay, useOutbox } from './use-outbox';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DEMO =
  process.env.NODE_ENV === 'production'
    ? []
    : [
        { label: 'Driver, Sri Lanka', email: 'lk.driver@demo.test' },
        {
          label: 'Driver, Sri Lanka (off duty)',
          email: 'lk.driver2@demo.test',
        },
        { label: 'Driver, Qatar', email: 'qa.driver@demo.test' },
      ];

/** How often the lists are asked for again while the app is open. */
const POLL_MS = 8_000;

const subscribeVisible = (notify: () => void) => {
  document.addEventListener('visibilitychange', notify);
  return () => document.removeEventListener('visibilitychange', notify);
};
const useVisible = () =>
  useSyncExternalStore(
    subscribeVisible,
    () => document.visibilityState === 'visible',
    () => true,
  );

export function DriverApp() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-driver-session');

  if (!isBrowser) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner label="Loading" />
      </div>
    );
  }
  if (!user) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 p-5">
        <Logo subtitle="Driver app" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Welcome back</h1>
          <p className="text-muted">Sign in to see today&rsquo;s deliveries.</p>
        </div>
        <SignIn client={client} demoAccounts={DEMO} />
      </main>
    );
  }
  return <Signed key={user.id} client={client} userId={user.id} />;
}

type Tab = 'jobs' | 'cash' | 'me';

function Signed({ client, userId }: { client: SessionClient; userId: string }) {
  const [tab, setTab] = useState<Tab>('jobs');
  const visible = useVisible();
  const install = useInstallPrompt();

  // Nothing is asked for while the screen is off or the phone has no signal.
  const [online, setOnline] = useState(true);
  const live = visible && online;
  const jobs = useLoad(
    `jobs-${userId}`,
    () => client.call((api) => api.driverJobs()),
    live ? POLL_MS : undefined,
  );
  const me = useLoad(
    `me-${userId}`,
    () => client.call((api) => api.driverMe()),
    live ? 30_000 : undefined,
  );
  const cash = useLoad(
    `cash-${userId}`,
    () => client.call((api) => api.driverCash()),
    live ? 30_000 : undefined,
  );
  const reloadJobs = jobs.reload;
  const reloadMe = me.reload;
  const reloadCash = cash.reload;
  const reloadAll = useCallback(() => {
    reloadJobs();
    reloadMe();
    reloadCash();
  }, [reloadJobs, reloadMe, reloadCash]);

  const outbox = useOutbox(client, userId, reloadAll);
  useEffect(() => {
    // The outbox tracks the connection; the lists follow it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOnline(outbox.online);
    if (outbox.online) reloadJobs();
  }, [outbox.online, reloadJobs]);

  const shown = overlay(jobs.data?.orders ?? [], outbox.pending);
  const onRoad = shown
    .filter((job) => job.status === 'out_for_delivery')
    .map((job) => job.id);
  const location = useLocationSharing(
    onRoad,
    me.data?.locationConsent ?? false,
    outbox.enqueue,
  );

  // A new job while the app is in the background: a notification, if allowed.
  const seen = useRef<Set<string>>(undefined);
  useEffect(() => {
    if (!jobs.data) return;
    const ids = new Set(jobs.data.orders.map((o) => o.id));
    const fresh = seen.current
      ? [...ids].filter((id) => !seen.current!.has(id))
      : [];
    seen.current = ids;
    if (
      fresh.length > 0 &&
      document.visibilityState === 'hidden' &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      'serviceWorker' in navigator
    ) {
      void navigator.serviceWorker.ready.then((registration) =>
        registration.showNotification('New delivery', {
          body: `${fresh.length} new ${fresh.length === 1 ? 'job' : 'jobs'} for you`,
          icon: '/icons/icon-192.png',
        }),
      );
    }
  }, [jobs.data]);

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'jobs', label: 'Jobs', count: shown.length },
    { id: 'cash', label: 'Cash', count: cash.data?.orders.length },
    { id: 'me', label: 'Me', count: outbox.problems.length },
  ];

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-md items-center justify-between gap-3 px-4">
          <Logo subtitle="Driver" />
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {location.sharing ? (
              <Badge tone="success">Sharing location</Badge>
            ) : null}
            {!outbox.online ? <Badge tone="warning">Offline</Badge> : null}
            {outbox.pending.length > 0 ? (
              <Badge tone="warning">{outbox.pending.length} to send</Badge>
            ) : null}
          </div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4 pb-28">
        {tab === 'jobs' ? (
          <JobsView
            jobs={jobs.data ? shown : undefined}
            loading={!jobs.error}
            error={jobs.error}
            offlineNotice={Boolean(jobs.error && jobs.data)}
            client={client}
            outbox={outbox}
            reload={reloadAll}
          />
        ) : tab === 'cash' ? (
          <CashView
            due={cash.data}
            error={cash.error}
            client={client}
            outbox={outbox}
            reload={reloadAll}
          />
        ) : (
          <MeView
            me={me.data}
            error={me.error}
            client={client}
            outbox={outbox}
            reload={reloadAll}
            sharing={location.sharing}
            locationError={location.error}
            install={install}
            onSignOut={() => void client.signOut()}
          />
        )}
      </main>
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto grid max-w-md grid-cols-3">
          {tabs.map((item) => (
            <Button
              key={item.id}
              variant="ghost"
              data-testid={`tab-${item.id}`}
              aria-current={tab === item.id ? 'page' : undefined}
              className={`min-h-14 rounded-none ${tab === item.id ? 'font-bold text-primary' : 'text-muted'}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {item.count ? ` (${item.count})` : ''}
            </Button>
          ))}
        </div>
      </nav>
    </>
  );
}
