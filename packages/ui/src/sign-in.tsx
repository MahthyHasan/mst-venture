'use client';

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
  const [form, setForm] = useState({ name: '', identifier: '', password: '' });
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
          const { name, identifier, password } = form;
          void run(() =>
            creating
              ? client.register({
                  name,
                  password,
                  ...(identifier.includes('@')
                    ? { email: identifier }
                    : { phone: identifier }),
                })
              : client.signIn(identifier, password),
          );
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
                    void run(() => client.signIn(account.email, DEMO_PASSWORD))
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
