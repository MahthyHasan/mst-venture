'use client';

import {
  ADDRESS_LABELS,
  MAX_ADDRESSES,
  type AddressInput,
  type Coordinates,
  type CountryCode,
  type SavedAddress,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Icon,
  Spinner,
  TextField,
  useAction,
  useLoad,
} from '@mst/ui';
import Link from 'next/link';
import { useState } from 'react';
import {
  composeLine,
  CountryAddressFields,
  emptyParts,
  partsToInput,
  type AddressParts,
} from './address-fields';
import { useMyOrders } from './orders';
import { PlacePicker } from './place-picker';
import { COUNTRY_NAMES } from './shop-types';
import { useStore } from './store';

export function Dashboard() {
  const { user, wishlist } = useStore();
  const orders = useMyOrders();
  const active =
    orders.data?.orders.filter(
      (o) => o.status !== 'delivered' && o.status !== 'cancelled',
    ).length ?? 0;
  const tiles = [
    ['/account/orders', 'Orders', orders.data?.orders.length ?? '…', Icon.box],
    ['/account/orders', 'On the way', orders.data ? active : '…', Icon.truck],
    ['/wishlist', 'Wishlist', wishlist.length, Icon.heart],
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-lg">
        Hello <strong>{user?.name}</strong>. From here you can follow your
        orders, keep delivery addresses and see your wishlist.
      </p>
      <ul className="grid gap-4 sm:grid-cols-3">
        {tiles.map(([href, label, value, icon]) => (
          <li key={label}>
            <Link
              href={href}
              className="flex items-center gap-4 rounded-2xl border border-border p-5 hover:border-primary"
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-primary text-accent">
                {icon({ width: 26, height: 26 })}
              </span>
              <span>
                <span className="block text-3xl font-bold">{value}</span>
                <span className="text-muted">{label}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One contact detail, with its verified state and a way to confirm it. */
function VerifyRow({
  label,
  value,
  channel,
  verified,
  reload,
}: {
  label: string;
  value: string | undefined;
  channel: 'email' | 'phone';
  verified: boolean | undefined;
  reload: () => void;
}) {
  const { client } = useStore();
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState(false);
  const [devCode, setDevCode] = useState<string>();
  const { busy, error, run } = useAction();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="font-medium">
            <bdi dir="ltr">{value || 'Not set'}</bdi>
          </dd>
        </div>
        {value ? (
          verified ? (
            <Badge tone="success">Verified</Badge>
          ) : (
            <div className="flex items-center gap-2">
              <Badge tone="warning">Not verified</Badge>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await client.call((api) =>
                      api.sendVerification({ channel }),
                    );
                    setDevCode(result.devCode);
                    setAsked(true);
                  })
                }
              >
                {asked ? 'Send a new code' : 'Verify'}
              </Button>
            </div>
          )
        ) : null}
      </div>
      {asked && !verified ? (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl bg-surface-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.confirmVerification({ channel, code }),
              );
              setAsked(false);
              setCode('');
              reload();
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
          <Button type="submit" disabled={busy || code.length !== 6}>
            Confirm
          </Button>
          {devCode ? (
            <p className="basis-full text-sm text-warning">
              Development only: no message is sent. Your code is{' '}
              <strong dir="ltr">{devCode}</strong>.
            </p>
          ) : null}
        </form>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
    </div>
  );
}

export function Profile() {
  const { client, user } = useStore();
  // The saved sign-in state can be older than the account, so ask the API.
  const me = useLoad(`me-${user?.id}`, () => client.call((api) => api.me()));
  const current = me.data ?? user;
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-col gap-4 rounded-2xl border border-border p-5">
        <div>
          <dt className="text-sm text-muted">Name</dt>
          <dd className="font-medium">{current?.name}</dd>
        </div>
        <VerifyRow
          label="Email"
          value={current?.email}
          channel="email"
          verified={current?.emailVerified}
          reload={me.reload}
        />
        <VerifyRow
          label="Phone"
          value={current?.phone}
          channel="phone"
          verified={current?.phoneVerified}
          reload={me.reload}
        />
      </dl>
      <p className="text-sm text-muted">
        To change your password,{' '}
        <Link href="/forgot-password" className="text-primary underline">
          use the password reset
        </Link>
        .
      </p>
    </div>
  );
}

/** The address fields that are the same in every country. */
type BaseForm = Omit<
  AddressInput,
  'coordinates' | 'postalCode' | 'zone' | 'street' | 'building' | 'unit'
>;

interface Editing {
  id?: string;
  form: BaseForm;
  /** The parts that differ by country. */
  parts: AddressParts;
  coordinates?: Coordinates;
}

const emptyForm = (country: CountryCode): BaseForm => ({
  label: 'Home',
  recipientName: '',
  recipientPhone: country === 'LK' ? '+94' : '+974',
  countryCode: country,
  areaCode: '',
  line: '',
  instructions: '',
  isDefault: false,
});

export function Addresses() {
  const { client, user, destination } = useStore();
  const saved = useLoad(`addresses-${user?.id}`, () =>
    client.call((api) => api.addresses()),
  );
  const [editing, setEditing] = useState<Editing>();
  const action = useAction();

  const country = editing?.form.countryCode ?? destination?.country ?? 'LK';
  const areas = useLoad(`areas-${country}`, () => client.api.areas(country));

  if (!saved.data) {
    return saved.error ? (
      <Alert tone="error" title={saved.error} />
    ) : (
      <Spinner label="Loading your addresses" />
    );
  }
  const list = saved.data.addresses;
  const start = (address?: SavedAddress) =>
    setEditing(
      address
        ? {
            id: address.id,
            form: {
              label: address.label,
              recipientName: address.recipientName,
              recipientPhone: address.recipientPhone,
              countryCode: address.countryCode,
              areaCode: address.areaCode,
              line: address.line,
              instructions: address.instructions ?? '',
              isDefault: address.isDefault,
            },
            parts: {
              postalCode: address.postalCode ?? '',
              zone: address.zone ?? '',
              street: address.street ?? '',
              building: address.building ?? '',
              unit: address.unit ?? '',
            },
            coordinates: address.coordinates,
          }
        : {
            form: {
              ...emptyForm(destination?.country ?? 'LK'),
              recipientName: user?.name ?? '',
              areaCode: destination?.area ?? '',
              isDefault: list.length === 0,
            },
            parts: emptyParts,
          },
    );

  if (editing) {
    const { form, parts, coordinates } = editing;
    const change = <K extends keyof BaseForm>(key: K, value: BaseForm[K]) =>
      setEditing({ ...editing, form: { ...form, [key]: value } });
    return (
      <form
        className="flex max-w-xl flex-col gap-4 rounded-2xl border border-border p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void action
            .run(async () => {
              if (!coordinates) {
                throw new Error('Choose the location of the address.');
              }
              const body: AddressInput = {
                ...form,
                ...partsToInput(form.countryCode, parts),
                line: form.line.trim() || composeLine(form.countryCode, parts),
                coordinates,
                instructions: form.instructions || undefined,
              };
              await client.call((api) =>
                editing.id
                  ? api.updateAddress(editing.id, body)
                  : api.createAddress(body),
              );
            })
            .then((ok) => {
              if (ok) {
                setEditing(undefined);
                saved.reload();
              }
            });
        }}
      >
        <h2 className="text-xl font-bold">
          {editing.id ? 'Edit address' : 'New address'}
        </h2>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Label
          <select
            value={form.label}
            onChange={(e) =>
              change('label', e.target.value as AddressInput['label'])
            }
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
          >
            {ADDRESS_LABELS.map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        </label>
        <TextField
          label="Recipient name"
          required
          value={form.recipientName}
          onChange={(e) => change('recipientName', e.target.value)}
        />
        <TextField
          label="Recipient phone"
          type="tel"
          required
          value={form.recipientPhone}
          onChange={(e) => change('recipientPhone', e.target.value)}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Country
          <select
            value={form.countryCode}
            onChange={(e) =>
              // The location and the parts of an address belong to a country.
              setEditing({
                ...editing,
                form: {
                  ...form,
                  countryCode: e.target.value as CountryCode,
                  areaCode: '',
                },
                parts: emptyParts,
                coordinates: undefined,
              })
            }
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
          >
            {(['LK', 'QA'] as const).map((code) => (
              <option key={code} value={code}>
                {COUNTRY_NAMES[code]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Area
          <select
            required
            value={form.areaCode}
            onChange={(e) => change('areaCode', e.target.value)}
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
          >
            <option value="">Choose an area</option>
            {areas.data?.areas.map((area) => (
              <option key={area.code} value={area.code}>
                {area.name}
              </option>
            ))}
          </select>
        </label>
        <CountryAddressFields
          country={form.countryCode}
          parts={parts}
          onChange={(next) => setEditing({ ...editing, parts: next })}
        />
        <TextField
          label={
            form.countryCode === 'QA'
              ? 'Address details (optional)'
              : 'Street address'
          }
          required={form.countryCode === 'LK'}
          hint={
            form.countryCode === 'QA'
              ? 'Landmark or directions. The zone and building above are used if this is empty.'
              : undefined
          }
          value={form.line}
          onChange={(e) => change('line', e.target.value)}
        />
        <PlacePicker
          // A new search when the country changes.
          key={form.countryCode}
          client={client}
          country={form.countryCode}
          value={coordinates}
          onChange={(point) => setEditing({ ...editing, coordinates: point })}
        />
        <TextField
          label="Delivery instructions (optional)"
          value={form.instructions ?? ''}
          onChange={(e) => change('instructions', e.target.value)}
        />
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={form.isDefault}
            onChange={(e) => change('isDefault', e.target.checked)}
            className="size-5 accent-primary"
          />
          Use as my default address
        </label>
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        <div className="flex gap-3">
          <Button type="submit" disabled={action.busy}>
            {action.busy ? 'Saving…' : 'Save address'}
          </Button>
          <Button variant="secondary" onClick={() => setEditing(undefined)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {list.length === 0 ? (
        <EmptyState title="No saved addresses yet">
          Save an address to fill in checkout faster.
        </EmptyState>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {list.map((address) => (
            <li
              key={address.id}
              className="flex flex-col gap-2 rounded-2xl border border-border p-5"
            >
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold">{address.label}</h2>
                {address.isDefault ? (
                  <Badge tone="success">Default</Badge>
                ) : null}
              </div>
              <p>{address.recipientName}</p>
              <p className="text-sm text-muted">
                <bdi dir="ltr">{address.recipientPhone}</bdi>
              </p>
              <p className="text-sm">
                {address.line}, {address.areaName},{' '}
                {COUNTRY_NAMES[address.countryCode]}
              </p>
              {address.coordinates ? (
                <p className="text-sm text-muted">Location saved</p>
              ) : (
                <p className="text-sm text-warning">
                  No location yet. Edit this address to add one.
                </p>
              )}
              {address.instructions ? (
                <p className="text-sm text-muted">{address.instructions}</p>
              ) : null}
              <div className="mt-2 flex gap-3">
                <Button variant="secondary" onClick={() => start(address)}>
                  Edit
                </Button>
                <Button
                  variant="danger"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await client.call((api) => api.deleteAddress(address.id));
                      saved.reload();
                    })
                  }
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button disabled={list.length >= MAX_ADDRESSES} onClick={() => start()}>
          {Icon.plus({ width: 18, height: 18 })} Add an address
        </Button>
        {list.length >= MAX_ADDRESSES ? (
          <p className="mt-2 text-sm text-muted">
            You can keep up to {MAX_ADDRESSES} addresses.
          </p>
        ) : null}
      </div>
    </div>
  );
}
