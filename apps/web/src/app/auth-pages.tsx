'use client';

import {
  Alert,
  Button,
  Icon,
  SignIn,
  TextField,
  useAction,
  useIsBrowser,
} from '@mst/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Page } from './parts';
import { DEMO_BUYER } from './shop-types';
import { useStore } from './store';

const RESET_KEY = 'mst-reset';

interface ResetState {
  identifier: string;
  /** Only present in development, where nothing is really sent. */
  devCode?: string;
  resetToken?: string;
}

const readReset = (): ResetState | undefined => {
  try {
    return JSON.parse(sessionStorage.getItem(RESET_KEY) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
};
const writeReset = (state: ResetState | undefined) =>
  state
    ? sessionStorage.setItem(RESET_KEY, JSON.stringify(state))
    : sessionStorage.removeItem(RESET_KEY);

function Narrow({
  title,
  crumb,
  children,
}: {
  title: string;
  crumb: string;
  children: ReactNode;
}) {
  return (
    <Page crumbs={[{ label: crumb }]}>
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <h1 className="text-center text-3xl font-bold tracking-tight">
          {title}
        </h1>
        {children}
      </div>
    </Page>
  );
}

export function LoginPage({ creating = false }: { creating?: boolean }) {
  const { client, user } = useStore();
  const router = useRouter();
  useEffect(() => {
    if (user) router.replace('/account');
  }, [user, router]);

  return (
    <Narrow
      title={creating ? 'Create your account' : 'Welcome back'}
      crumb={creating ? 'Sign up' : 'Sign in'}
    >
      {/* A new form when the mode changes, so the right fields show. */}
      <SignIn
        key={String(creating)}
        client={client}
        canRegister
        startCreating={creating}
        demoAccounts={DEMO_BUYER}
        footer={
          <Link
            href="/forgot-password"
            className="text-sm text-primary underline"
          >
            Forgot your password?
          </Link>
        }
      />
      <p className="text-center text-sm text-muted">
        {creating ? (
          <>
            Already have an account?{' '}
            <Link href="/login" className="text-primary underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{' '}
            <Link href="/signup" className="text-primary underline">
              Create an account
            </Link>
          </>
        )}
      </p>
    </Narrow>
  );
}

export function ForgotPassword() {
  const { client } = useStore();
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const action = useAction();

  return (
    <Narrow title="Forgot your password?" crumb="Forgot password">
      <p className="text-center text-muted">
        Enter your email or phone number. We will send a 6-digit code.
      </p>
      <form
        className="flex flex-col gap-4 rounded-2xl border border-border p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void action
            .run(async () => {
              const result = await client.api.forgotPassword({ identifier });
              writeReset({ identifier, devCode: result.devCode });
            })
            .then((ok) => {
              if (ok) router.push('/verify');
            });
        }}
      >
        <TextField
          label="Email or phone number"
          autoComplete="username"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        <Button type="submit" disabled={action.busy}>
          {action.busy ? 'Sending…' : 'Send the code'}
        </Button>
      </form>
      <Link href="/login" className="text-center text-primary underline">
        Back to sign in
      </Link>
    </Narrow>
  );
}

export function VerifyCode() {
  const isBrowser = useIsBrowser();
  const { client } = useStore();
  const router = useRouter();
  const [code, setCode] = useState('');
  const action = useAction();
  const state = isBrowser ? readReset() : undefined;

  return (
    <Narrow title="Enter the code" crumb="Verify">
      {!isBrowser ? null : !state ? (
        <Alert tone="warning" title="Start again">
          <Link href="/forgot-password" className="underline">
            Ask for a new code
          </Link>
        </Alert>
      ) : (
        <>
          <p className="text-center text-muted">
            We sent a 6-digit code to <strong>{state.identifier}</strong>. It
            works for 10 minutes.
          </p>
          {state.devCode ? (
            <Alert tone="warning" title="Development only">
              No message is sent from this environment. Your code is{' '}
              <strong dir="ltr">{state.devCode}</strong>.
            </Alert>
          ) : null}
          <form
            className="flex flex-col gap-4 rounded-2xl border border-border p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void action
                .run(async () => {
                  const result = await client.api.verifyResetCode({
                    identifier: state.identifier,
                    code,
                  });
                  writeReset({
                    identifier: state.identifier,
                    resetToken: result.resetToken,
                  });
                })
                .then((ok) => {
                  if (ok) router.push('/reset-password');
                });
            }}
          >
            <TextField
              label="6-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            {action.error ? <Alert tone="error" title={action.error} /> : null}
            <Button type="submit" disabled={action.busy || code.length !== 6}>
              {action.busy ? 'Checking…' : 'Verify the code'}
            </Button>
          </form>
          <Link
            href="/forgot-password"
            className="text-center text-primary underline"
          >
            Send a new code
          </Link>
        </>
      )}
    </Narrow>
  );
}

export function ResetPassword() {
  const isBrowser = useIsBrowser();
  const { client } = useStore();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const action = useAction();
  const state = isBrowser ? readReset() : undefined;
  const mismatch = again !== '' && again !== password;

  return (
    <Narrow title="Choose a new password" crumb="Reset password">
      {!isBrowser ? null : !state?.resetToken ? (
        <Alert tone="warning" title="Verify your code first">
          <Link href="/forgot-password" className="underline">
            Start again
          </Link>
        </Alert>
      ) : (
        <form
          className="flex flex-col gap-4 rounded-2xl border border-border p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (mismatch || !state.resetToken) return;
            const resetToken = state.resetToken;
            void action
              .run(() =>
                client.api.resetPassword({
                  resetToken,
                  newPassword: password,
                }),
              )
              .then((ok) => {
                if (ok) {
                  writeReset(undefined);
                  router.push('/password-updated');
                }
              });
          }}
        >
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 10 characters"
            required
            minLength={10}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label="Repeat the new password"
            type="password"
            autoComplete="new-password"
            required
            error={mismatch ? 'The passwords do not match' : undefined}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          {action.error ? <Alert tone="error" title={action.error} /> : null}
          <Button type="submit" disabled={action.busy || mismatch}>
            {action.busy ? 'Saving…' : 'Update password'}
          </Button>
        </form>
      )}
    </Narrow>
  );
}

export function PasswordUpdated() {
  return (
    <Page crumbs={[{ label: 'Password updated' }]}>
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-3xl border border-border p-8 text-center">
        <span className="flex size-20 items-center justify-center rounded-full bg-primary text-accent">
          {Icon.check({ width: 40, height: 40 })}
        </span>
        <h1 className="text-3xl font-bold">Password updated</h1>
        <p className="text-muted">
          You were signed out on all devices. Sign in with your new password.
        </p>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center rounded-lg bg-primary px-6 font-semibold text-accent"
        >
          Sign in
        </Link>
      </div>
    </Page>
  );
}
