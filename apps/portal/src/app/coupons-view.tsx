'use client';

import type { Coupon, CountryCode, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatMoney,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

const worth = (c: Coupon) =>
  c.kind === 'percent'
    ? `${c.value / 100}% off${c.maxDiscount ? `, up to ${formatMoney(c.maxDiscount, c.currency)}` : ''}`
    : `${formatMoney(c.value, c.currency)} off`;

/** Discount codes: one set per country, each with its own limits. */
export function CouponsView({
  client,
  user,
  countries,
}: {
  client: SessionClient;
  user: User;
  countries: CountryCode[];
}) {
  const list = useLoad(`coupons-${user.id}`, () =>
    client.call((api) => api.coupons()),
  );
  const [form, setForm] = useState({
    countryCode: '',
    code: '',
    kind: 'percent',
    value: '',
    maxDiscount: '',
    minSubtotal: '',
    usageLimit: '',
    perUserLimit: '',
    endsOn: '',
  });
  const { busy, error, run } = useAction();
  const country = (form.countryCode || countries[0]) as CountryCode;
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const submit = () =>
    run(async () => {
      const percent = form.kind === 'percent';
      const value = percent
        ? Math.round(Number(form.value) * 100)
        : parseMoney(form.value);
      if (!value) throw new Error('Enter what the code takes off.');
      await client.call((api) =>
        api.createCoupon({
          countryCode: country,
          code: form.code,
          kind: form.kind as 'percent' | 'fixed',
          value,
          minSubtotal: form.minSubtotal
            ? (parseMoney(form.minSubtotal) ?? 0)
            : 0,
          ...(percent &&
            form.maxDiscount && { maxDiscount: parseMoney(form.maxDiscount) }),
          ...(form.usageLimit && { usageLimit: Number(form.usageLimit) }),
          ...(form.perUserLimit && { perUserLimit: Number(form.perUserLimit) }),
          // Ends at the end of the chosen day, in UTC.
          ...(form.endsOn && { endsAt: `${form.endsOn}T23:59:59.000Z` }),
        }),
      );
      setForm({ ...form, code: '', value: '', maxDiscount: '' });
      list.reload();
    });

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Add a discount code</h2>
        <p className="text-sm text-muted">
          A code works in one country. The server works out the discount, so the
          shop cannot be tricked into a different price.
        </p>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Country
            <select
              className={select}
              value={country}
              onChange={(e) => set({ countryCode: e.target.value })}
            >
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <TextField
            label="Code"
            dir="ltr"
            required
            hint="Letters, numbers and dashes"
            value={form.code}
            onChange={(e) => set({ code: e.target.value.toUpperCase() })}
          />
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Type
            <select
              className={select}
              value={form.kind}
              onChange={(e) => set({ kind: e.target.value })}
            >
              <option value="percent">Percentage of the items</option>
              <option value="fixed">Fixed amount</option>
            </select>
          </label>
          <TextField
            label={form.kind === 'percent' ? 'Percent off' : 'Amount off'}
            inputMode="decimal"
            required
            value={form.value}
            onChange={(e) => set({ value: e.target.value })}
          />
          {form.kind === 'percent' ? (
            <TextField
              label="Highest discount (optional)"
              inputMode="decimal"
              value={form.maxDiscount}
              onChange={(e) => set({ maxDiscount: e.target.value })}
            />
          ) : null}
          <TextField
            label="Minimum items total (optional)"
            inputMode="decimal"
            value={form.minSubtotal}
            onChange={(e) => set({ minSubtotal: e.target.value })}
          />
          <TextField
            label="Total uses (optional)"
            inputMode="numeric"
            value={form.usageLimit}
            onChange={(e) => set({ usageLimit: e.target.value })}
          />
          <TextField
            label="Uses per customer (optional)"
            inputMode="numeric"
            value={form.perUserLimit}
            onChange={(e) => set({ perUserLimit: e.target.value })}
          />
          <TextField
            label="Last day (optional)"
            type="date"
            value={form.endsOn}
            onChange={(e) => set({ endsOn: e.target.value })}
          />
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy || !form.code || !form.value}>
              Add the code
            </Button>
          </div>
        </form>
        {error ? <Alert tone="error" title={error} /> : null}
      </Card>

      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading codes" />
        )
      ) : list.data.coupons.length === 0 ? (
        <EmptyState title="No discount codes yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {list.data.coupons.map((c) => (
            <CouponRow
              key={c.id}
              client={client}
              coupon={c}
              reload={list.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function CouponRow({
  client,
  coupon,
  reload,
}: {
  client: SessionClient;
  coupon: Coupon;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            <span dir="ltr">{coupon.code}</span>{' '}
            <span className="text-sm text-muted">{coupon.countryCode}</span>
          </p>
          <p className="text-sm text-muted">
            {worth(coupon)}
            {coupon.minSubtotal > 0
              ? ` · over ${formatMoney(coupon.minSubtotal, coupon.currency)}`
              : ''}
            {coupon.endsAt ? ` · until ${coupon.endsAt.slice(0, 10)}` : ''}
          </p>
          <p className="text-sm text-muted">
            Used {coupon.used}
            {coupon.usageLimit ? ` of ${coupon.usageLimit}` : ''}
            {coupon.perUserLimit
              ? ` · ${coupon.perUserLimit} per customer`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={coupon.isActive ? 'success' : 'neutral'}>
            {coupon.isActive ? 'Active' : 'Paused'}
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await client.call((api) =>
                  api.updateCoupon(coupon.id, { isActive: !coupon.isActive }),
                );
                reload();
              })
            }
          >
            {coupon.isActive ? 'Pause' : 'Resume'}
          </Button>
        </div>
      </div>
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}
