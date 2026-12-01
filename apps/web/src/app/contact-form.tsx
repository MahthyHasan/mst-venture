'use client';

import { Alert, Button, Icon, TextField, useAction } from '@mst/ui';
import { useState } from 'react';
import { Page } from './parts';
import { COUNTRY_NAMES } from './shop-types';
import { useStore } from './store';

export function ContactPage() {
  const { client, user } = useStore();
  const [form, setForm] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    phone: '',
    message: '',
  });
  const [sent, setSent] = useState(false);
  const action = useAction();
  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  return (
    <Page crumbs={[{ label: 'Contact us' }]} title="Contact us">
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_360px]">
        {sent ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-border p-8 text-center">
            <span className="flex size-16 items-center justify-center rounded-full bg-primary text-accent">
              {Icon.check({ width: 32, height: 32 })}
            </span>
            <h2 className="text-2xl font-bold">Message received</h2>
            <p className="text-muted">
              Thank you. Our team will reply to {form.email}.
            </p>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4 rounded-2xl border border-border p-6"
            onSubmit={(event) => {
              event.preventDefault();
              void action
                .run(() =>
                  client.api.contact({
                    name: form.name,
                    email: form.email,
                    phone: form.phone || undefined,
                    message: form.message,
                  }),
                )
                .then((ok) => {
                  if (ok) setSent(true);
                });
            }}
          >
            <h2 className="text-xl font-bold">Send us a message</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Your name"
                autoComplete="name"
                required
                {...field('name')}
              />
              <TextField
                label="Email"
                type="email"
                autoComplete="email"
                required
                {...field('email')}
              />
            </div>
            <TextField
              label="Phone (optional)"
              type="tel"
              autoComplete="tel"
              hint="With the country code"
              {...field('phone')}
            />
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Message
              <textarea
                required
                minLength={10}
                maxLength={2000}
                rows={6}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                className="rounded-xl border border-border bg-surface p-3.5 text-base hover:border-muted"
              />
            </label>
            {action.error ? <Alert tone="error" title={action.error} /> : null}
            <div>
              <Button type="submit" size="lg" disabled={action.busy}>
                {action.busy ? 'Sending…' : 'Send message'}
              </Button>
            </div>
          </form>
        )}

        <aside className="flex flex-col gap-4 rounded-2xl border border-border bg-primary-soft p-6">
          <h2 className="text-xl font-bold">Where we deliver</h2>
          <ul className="flex flex-col gap-2">
            {(['LK', 'QA'] as const).map((code) => (
              <li key={code} className="flex items-center gap-3">
                {Icon.pin({ className: 'text-primary' })}
                {COUNTRY_NAMES[code]}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">
            Questions about an order? Include the order number from your order
            page so we can find it quickly.
          </p>
        </aside>
      </div>
    </Page>
  );
}
