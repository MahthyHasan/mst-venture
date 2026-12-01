'use client';

import { ApiRequestError } from '@mst/contracts';
import { useState, type ReactNode } from 'react';
import { Button } from './button.js';
import { Alert } from './feedback.js';
import { useAction } from './hooks.js';
import { Card } from './layout.js';
import type { SessionClient } from './session-client.js';
import { TextField } from './text-field.js';

export interface DemoAccount {
  label: string;
  email: string;
}

const DEMO_PASSWORD = 'demo-password-123';

/** Sign-in form, with registration for customers. */
export function SignIn({
  client,
  canRegister = false,
  demoAccounts = [],
  startCreating = false,
  footer,
}: {
  client: SessionClient;
  canRegister?: boolean;
  /** Shortcuts for local demonstrations. Leave empty in production. */
  demoAccounts?: DemoAccount[];
  /** Opens on the registration form. */
  startCreating?: boolean;
  /** Extra links under the form, such as a password reset link. */
  footer?: ReactNode;
}) {
  const [creating, setCreating] = useState(startCreating);
  const [form, setForm] = useState({
    name: '',
    identifier: '',
    password: '',
    mfaCode: '',
  });
  // Set when the account uses two-step sign-in.
  const [needsCode, setNeedsCode] = useState(false);
  const { busy, error, run } = useAction();
  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  return (
    <Card>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const { name, identifier, password, mfaCode } = form;
          void run(async () => {
            if (creating) {
              return client.register({
                name,
                password,
                ...(identifier.includes('@')
                  ? { email: identifier }
                  : { phone: identifier }),
              });
            }
            try {
              await client.signIn(identifier, password, mfaCode || undefined);
            } catch (error) {
              // The password was right; the account also needs a code.
              if (
                error instanceof ApiRequestError &&
                error.code === 'MFA_REQUIRED'
              ) {
                setNeedsCode(true);
                return;
              }
              throw error;
            }
          });
        }}
      >
        <h2 className="text-lg font-semibold">
          {creating ? 'Create an account' : 'Sign in'}
        </h2>
        {creating ? (
          <TextField label="Your name" required {...field('name')} />
        ) : null}
        <TextField
          label="Email or phone number"
          autoComplete="username"
          required
          {...field('identifier')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete={creating ? 'new-password' : 'current-password'}
          hint={creating ? 'At least 10 characters' : undefined}
          required
          {...field('password')}
        />
        {needsCode && !creating ? (
          <TextField
            label="Authentication code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            hint="From your authenticator app, or one of your recovery codes"
            {...field('mfaCode')}
          />
        ) : null}
        {error ? <Alert tone="error" title={error} /> : null}
        <Button type="submit" disabled={busy}>
          {busy ? 'Please wait' : creating ? 'Create account' : 'Sign in'}
        </Button>
        {canRegister ? (
          <Button variant="secondary" onClick={() => setCreating(!creating)}>
            {creating ? 'I already have an account' : 'Create an account'}
          </Button>
        ) : null}
        {footer}
        {demoAccounts.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <p className="text-sm text-muted">Demo accounts</p>
            <div className="flex flex-wrap gap-2">
              {demoAccounts.map((account) => (
                <Button
                  key={account.email}
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      try {
                        await client.signIn(account.email, DEMO_PASSWORD);
                      } catch (error) {
                        // Fills the form, so only the code is left to type.
                        if (
                          error instanceof ApiRequestError &&
                          error.code === 'MFA_REQUIRED'
                        ) {
                          setForm({
                            ...form,
                            identifier: account.email,
                            password: DEMO_PASSWORD,
                          });
                          setNeedsCode(true);
                          return;
                        }
                        throw error;
                      }
                    })
                  }
                >
                  {account.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </form>
    </Card>
  );
}
