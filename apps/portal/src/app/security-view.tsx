'use client';

import type { MfaSetupResult, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

/**
 * Sets up two-step sign-in: a secret for an authenticator app, then the first
 * code, then recovery codes that are shown once.
 */
export function MfaSetup({
  client,
  onDone,
}: {
  client: SessionClient;
  /** Called when the person has saved their recovery codes. */
  onDone: () => void;
}) {
  const [setup, setSetup] = useState<MfaSetupResult>();
  const [recovery, setRecovery] = useState<string[]>();
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  if (recovery) {
    return (
      <Card className="flex max-w-xl flex-col gap-4">
        <h2 className="text-xl font-bold">Save your recovery codes</h2>
        <p className="text-muted">
          If you lose your phone, each of these signs you in once. They are
          shown only now. Keep them somewhere safe, apart from your password.
        </p>
        <ul
          dir="ltr"
          className="grid grid-cols-2 gap-2 rounded-xl bg-surface-muted p-4 font-mono"
        >
          {recovery.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
            className="size-5"
          />
          I have saved these codes
        </label>
        <div>
          <Button disabled={!saved} onClick={onDone}>
            Continue
          </Button>
        </div>
      </Card>
    );
  }

  if (!setup) {
    return (
      <Card className="flex max-w-xl flex-col gap-4">
        <h2 className="text-xl font-bold">Set up two-step sign-in</h2>
        <p className="text-muted">
          After your password, you will enter a 6-digit code from an
          authenticator app on your phone (such as Google Authenticator,
          Microsoft Authenticator or Authy).
        </p>
        {error ? <Alert tone="error" title={error} /> : null}
        <div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () =>
                setSetup(await client.call((api) => api.mfaSetup())),
              )
            }
          >
            {busy ? 'Please wait' : 'Start'}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="flex max-w-xl flex-col gap-4">
      <h2 className="text-xl font-bold">Add this account to your app</h2>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-muted">
        <li>
          In your authenticator app, choose <strong>Add account</strong> and
          then <strong>Enter a setup key</strong>.
        </li>
        <li>Type this key. The account name can be anything.</li>
      </ol>
      <p
        dir="ltr"
        className="rounded-xl bg-surface-muted p-4 text-center font-mono text-lg tracking-widest break-all"
      >
        {setup.secret.match(/.{1,4}/g)?.join(' ')}
      </p>
      <p className="text-sm text-muted">
        On a phone, you can also{' '}
        <a className="text-primary underline" href={setup.otpauthUri}>
          open the setup link
        </a>
        .
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await client.call((api) => api.mfaEnable({ code }));
            setRecovery(result.recoveryCodes);
          });
        }}
      >
        <TextField
          label="Code from the app"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          dir="ltr"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        {error ? <Alert tone="error" title={error} /> : null}
        <div>
          <Button type="submit" disabled={busy || code.length !== 6}>
            {busy ? 'Checking' : 'Turn on'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Shown to an admin whose role needs two-step sign-in before they can work. */
export function MfaRequired({
  client,
  user,
}: {
  client: SessionClient;
  user: User;
}) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 p-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">
          One more step, {user.name}
        </h1>
        <p className="mt-1 text-muted">
          Your role can change who has access, so it needs two-step sign-in
          before you can use the portal.
        </p>
      </header>
      {/* Signing in again picks up the new setting and asks for the code. */}
      <MfaSetup client={client} onDone={() => void client.signOut()} />
      <div>
        <Button variant="ghost" onClick={() => void client.signOut()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

/** The Security page: two-step sign-in status, and turning it off. */
export function SecurityView({
  client,
  user,
}: {
  client: SessionClient;
  user: User;
}) {
  const [creds, setCreds] = useState({ password: '', code: '' });
  const [off, setOff] = useState(false);
  const { busy, error, run } = useAction();
  const required = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );

  if (!user.mfaEnabled) {
    return <MfaSetup client={client} onDone={() => void client.signOut()} />;
  }
  return (
    <Card className="flex max-w-xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <h2 className="text-xl font-bold">Two-step sign-in</h2>
        <Badge tone="success">On</Badge>
      </div>
      <p className="text-muted">
        Signing in needs a code from your authenticator app, or one of your
        recovery codes.
      </p>
      {required ? (
        <p className="text-sm text-muted">
          Your role requires it, so it cannot be turned off.
        </p>
      ) : off ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) => api.mfaDisable(creds));
              await client.signOut();
            });
          }}
        >
          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={creds.password}
            onChange={(e) => setCreds({ ...creds, password: e.target.value })}
          />
          <TextField
            label="Code or recovery code"
            required
            dir="ltr"
            value={creds.code}
            onChange={(e) => setCreds({ ...creds, code: e.target.value })}
          />
          {error ? <Alert tone="error" title={error} /> : null}
          <div className="flex gap-3">
            <Button type="submit" variant="danger" disabled={busy}>
              Turn off
            </Button>
            <Button variant="secondary" onClick={() => setOff(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setOff(true)}>
            Turn off…
          </Button>
        </div>
      )}
    </Card>
  );
}
