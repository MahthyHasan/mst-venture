'use client';

import type { DriverMe } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useEffect, useState } from 'react';
import type { Outbox } from './use-outbox';

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

/** Catches the browser's offer to install the app, to show it on the Me tab. */
export function useInstallPrompt() {
  const [offer, setOffer] = useState<InstallEvent>();
  useEffect(() => {
    const catchIt = (event: Event) => {
      event.preventDefault();
      setOffer(event as InstallEvent);
    };
    const done = () => setOffer(undefined);
    window.addEventListener('beforeinstallprompt', catchIt);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', catchIt);
      window.removeEventListener('appinstalled', done);
    };
  }, []);
  return offer;
}

const toKey = (base64: string) => {
  const padded = base64.replaceAll('-', '+').replaceAll('_', '/');
  const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function MeView({
  me,
  error,
  client,
  outbox,
  reload,
  sharing,
  locationError,
  install,
  onSignOut,
}: {
  me: DriverMe | undefined;
  error: string | undefined;
  client: SessionClient;
  outbox: Outbox;
  reload: () => void;
  sharing: boolean;
  locationError: string | undefined;
  install: InstallEvent | undefined;
  onSignOut: () => void;
}) {
  const action = useAction();
  const [reason, setReason] = useState('');
  const [alerts, setAlerts] = useState<string>();

  if (!me) {
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <p role="status" className="text-muted">
        Loading…
      </p>
    );
  }

  const call = (work: () => Promise<unknown>) =>
    void action.run(async () => {
      await work();
      reload();
    });
  const next = me.upcoming[0];

  const enableAlerts = () =>
    void action.run(async () => {
      const { publicKey } = await client.call((api) => api.pushKey());
      if (!publicKey) {
        setAlerts('New jobs will reach you by SMS.');
        return;
      }
      if (!('PushManager' in window) || !('serviceWorker' in navigator)) {
        setAlerts(
          'This browser cannot show alerts. New jobs will come by SMS.',
        );
        return;
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        setAlerts('Alerts are blocked. New jobs will come by SMS.');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: toKey(publicKey),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error('no keys');
      }
      await client.call((api) =>
        api.subscribePush({
          endpoint: json.endpoint!,
          keys: { p256dh: json.keys!.p256dh!, auth: json.keys!.auth! },
        }),
      );
      setAlerts('Alerts are on for this phone.');
    });

  return (
    <div className="flex flex-col gap-5" data-testid="me">
      <div>
        <h1 className="text-xl font-bold">{me.name}</h1>
        {me.vehicle ? (
          <p className="text-sm text-muted">
            {me.vehicle.kind} · <bdi dir="ltr">{me.vehicle.plate}</bdi>
          </p>
        ) : null}
      </div>
      {action.error ? <Alert tone="error" title={action.error} /> : null}

      {!me.hasProfile ? (
        <Alert tone="warning" title="Your details are not set up yet">
          Ask your manager to add your phone number and vehicle. Until then you
          cannot be given deliveries.
        </Alert>
      ) : null}

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Shift</h2>
        {me.shift ? (
          <>
            <p className="text-sm">
              On shift since{' '}
              {me.shift.startedAt ? time(me.shift.startedAt) : '—'}, until{' '}
              {time(me.shift.endsAt)}.
            </p>
            <Button
              variant="secondary"
              disabled={action.busy || !outbox.online}
              onClick={() =>
                call(() => client.call((api) => api.driverEndShift()))
              }
            >
              End shift
            </Button>
          </>
        ) : next ? (
          <>
            <p className="text-sm">
              Planned: {time(next.startsAt)} to {time(next.endsAt)}.
            </p>
            <Button
              disabled={action.busy || !outbox.online}
              onClick={() =>
                call(() =>
                  client.call((api) =>
                    api.driverStartShift({ shiftId: next.id }),
                  ),
                )
              }
            >
              Start shift
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted">
            No shift is planned. Ask your manager.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Availability</h2>
        {me.availability === 'available' ? (
          <>
            <TextField
              label="Reason for a break (optional)"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <Button
              variant="secondary"
              disabled={action.busy || !outbox.online || !me.hasProfile}
              onClick={() =>
                call(() =>
                  client.call((api) =>
                    api.setAvailability({
                      available: false,
                      ...(reason.trim() && { reason: reason.trim() }),
                    }),
                  ),
                )
              }
            >
              Take a break
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm">
              On a break
              {me.unavailableReason ? `: ${me.unavailableReason}` : ''}. You get
              no new jobs.
            </p>
            <Button
              disabled={action.busy || !outbox.online}
              onClick={() =>
                call(() =>
                  client.call((api) =>
                    api.setAvailability({ available: true }),
                  ),
                )
              }
            >
              Back from break
            </Button>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Sharing my location</h2>
        <p className="text-sm text-muted">
          If you agree, the app shares where you are with the office and with
          the recipient, only while a delivery is on the road. It stops when you
          complete or fail it. Places are deleted after a few days. Nothing is
          shared in the background: keep the app open.
        </p>
        {sharing ? <Badge tone="success">Sharing location</Badge> : null}
        {locationError ? <Alert tone="warning" title={locationError} /> : null}
        <Button
          variant={me.locationConsent ? 'secondary' : 'primary'}
          disabled={action.busy || !outbox.online || !me.hasProfile}
          onClick={() =>
            call(() =>
              client.call((api) => api.giveConsent(!me.locationConsent)),
            )
          }
        >
          {me.locationConsent
            ? 'Stop sharing my location'
            : 'I agree to share my location'}
        </Button>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Alerts for new jobs</h2>
        <p className="text-sm text-muted">
          Turn on alerts to hear about new deliveries on this phone. Without
          them you get an SMS.
        </p>
        {alerts ? <Alert tone="neutral" title={alerts} /> : null}
        <Button
          variant="secondary"
          disabled={action.busy || !outbox.online}
          onClick={enableAlerts}
        >
          Turn on alerts
        </Button>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Install the app</h2>
        {install ? (
          <Button variant="secondary" onClick={() => void install.prompt()}>
            Install on this phone
          </Button>
        ) : (
          <p className="text-sm text-muted">
            iPhone: tap Share, then Add to Home Screen. Android: open the
            browser menu and choose Install app.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <h2 className="font-semibold">Saved on this phone</h2>
        <p className="text-sm" data-testid="queue-count">
          {outbox.pending.length === 0
            ? 'Everything has been sent.'
            : `${outbox.pending.length} waiting to be sent${outbox.online ? '' : ' when you are back online'}.`}
        </p>
        {outbox.lastError ? (
          <Alert tone="warning" title="Could not send yet">
            {outbox.lastError}
          </Alert>
        ) : null}
        {outbox.problems.map((item) => (
          <Alert key={item.seq} tone="error" title={`${item.type} was refused`}>
            <p>{item.problem}</p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={() => void outbox.dismiss(item.seq!)}
            >
              Dismiss
            </Button>
          </Alert>
        ))}
        <Button
          variant="secondary"
          disabled={!outbox.online || outbox.flushing}
          onClick={() => void outbox.flush()}
        >
          Send now
        </Button>
      </section>

      <Button variant="ghost" onClick={onSignOut}>
        Sign out
      </Button>
    </div>
  );
}
