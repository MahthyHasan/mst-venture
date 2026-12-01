'use client';

import {
  Alert,
  Button,
  Card,
  Logo,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

/** The page an invitation link opens: choose a password, then sign in. */
export function InviteAccept({
  client,
  token,
  done,
}: {
  client: SessionClient;
  token: string;
  /** Called when the person leaves this page, with the link cleared. */
  done: () => void;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [created, setCreated] = useState(false);
  const { busy, error, run } = useAction();
  const mismatch = again !== '' && again !== password;

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Logo subtitle="Operations portal" />
        {created ? (
          <Card className="flex flex-col gap-3">
            <h1 className="text-xl font-bold">Your account is ready</h1>
            <p className="text-muted">Sign in with your email and password.</p>
            <Button onClick={done}>Go to sign in</Button>
          </Card>
        ) : (
          <Card>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (mismatch) return;
                void run(async () => {
                  await client.api.acceptInvitation({ token, password });
                  setCreated(true);
                });
              }}
            >
              <h1 className="text-xl font-bold">Join the team</h1>
              <p className="text-sm text-muted">
                Choose a password to finish creating your account.
              </p>
              <TextField
                label="Password"
                type="password"
                autoComplete="new-password"
                hint="At least 10 characters"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <TextField
                label="Repeat the password"
                type="password"
                autoComplete="new-password"
                required
                error={mismatch ? 'The passwords do not match' : undefined}
                value={again}
                onChange={(e) => setAgain(e.target.value)}
              />
              {error ? <Alert tone="error" title={error} /> : null}
              <Button type="submit" disabled={busy || mismatch}>
                {busy ? 'Please wait' : 'Create my account'}
              </Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
