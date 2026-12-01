'use client';

import type {
  Branch,
  CountryCode,
  SetupMarket,
  User,
  Warehouse,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  moneyInput,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES, type Scope } from './portal-shared';
import { ZonesSection } from './zones-section';

/** How buyers may pay in one market. Group admin only. */
function MarketPayment({
  client,
  market,
  reload,
}: {
  client: SessionClient;
  market: SetupMarket;
  reload: () => void;
}) {
  const payment = market.payment;
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(
    payment.codMaxTotal ? moneyInput(payment.codMaxTotal) : '',
  );
  const [details, setDetails] = useState(payment.bankDetails ?? '');
  const { busy, error, run } = useAction();
  const save = (
    change: Parameters<SessionClient['api']['updateMarket']>[1]['payment'],
  ) =>
    run(async () => {
      await client.call((api) =>
        api.updateMarket(market.countryCode, { payment: change }),
      );
      reload();
    });
  return (
    <div className="w-full">
      <button
        type="button"
        className="text-sm text-primary underline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Payment settings
      </button>
      {open ? (
        <div className="mt-2 flex flex-col gap-3 rounded-xl bg-surface-muted p-3">
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={payment.codEnabled}
              disabled={busy}
              onChange={(e) => void save({ codEnabled: e.target.checked })}
            />
            Cash on delivery
          </label>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const minor = limit ? parseMoney(limit) : null;
              if (limit && !minor) return;
              void save({ codMaxTotal: minor });
            }}
          >
            <div className="w-48">
              <TextField
                label="Largest cash order (empty: no limit)"
                inputMode="decimal"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" variant="secondary" disabled={busy}>
              Save the limit
            </Button>
          </form>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={payment.bankTransferEnabled}
              disabled={busy || !payment.bankDetails}
              onChange={(e) =>
                void save({ bankTransferEnabled: e.target.checked })
              }
            />
            Bank transfer (needs account details below)
          </label>
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save({ bankDetails: details.trim() || null });
            }}
          >
            <TextField
              label="Bank details shown to buyers"
              hint="Bank, account name and number. Shown to buyers who choose a transfer."
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
            <div>
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={busy}
              >
                Save the details
              </Button>
            </div>
          </form>
          <p className="text-xs text-muted">
            Card payment needs a payment provider, which is set up by the
            developer, not here.
          </p>
          {error ? <Alert tone="error" title={error} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function Markets({
  client,
  markets,
  editable,
  reload,
}: {
  client: SessionClient;
  markets: SetupMarket[];
  /** Only the group admin can open or close a market. */
  editable: boolean;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Markets</h2>
      <p className="text-sm text-muted">
        A closed market shows no products and takes no orders.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {markets.map((market) => (
          <li
            key={market.countryCode}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div>
              <p className="font-medium">{market.name}</p>
              <p className="text-sm text-muted">
                {COUNTRY_NAMES[market.countryCode]} · {market.currency} ·{' '}
                {market.timeZone}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Badge tone={market.isEnabled ? 'success' : 'error'}>
                {market.isEnabled ? 'Open for orders' : 'Closed'}
              </Badge>
              {editable ? (
                <Button
                  size="sm"
                  variant={market.isEnabled ? 'danger' : 'secondary'}
                  disabled={busy}
                  onClick={() => {
                    if (
                      market.isEnabled &&
                      !window.confirm(
                        `Close ${COUNTRY_NAMES[market.countryCode]} for orders? Shoppers there will see no products.`,
                      )
                    ) {
                      return;
                    }
                    void run(async () => {
                      await client.call((api) =>
                        api.updateMarket(market.countryCode, {
                          isEnabled: !market.isEnabled,
                        }),
                      );
                      reload();
                    });
                  }}
                >
                  {market.isEnabled ? 'Close' : 'Open'}
                </Button>
              ) : null}
            </div>
            {editable ? (
              <MarketPayment client={client} market={market} reload={reload} />
            ) : null}
          </li>
        ))}
      </ul>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

function Organization({
  client,
  name,
  reload,
}: {
  client: SessionClient;
  name: string;
  reload: () => void;
}) {
  const [value, setValue] = useState(name);
  const { busy, error, run } = useAction();
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Organization</h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await client.call((api) => api.updateOrganization({ name: value }));
            reload();
          });
        }}
      >
        <TextField
          label="Name"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" disabled={busy || value === name}>
          Save
        </Button>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

type Place = Branch | Warehouse;

function Locations({
  client,
  kind,
  items,
  branches,
  countries,
  reload,
}: {
  client: SessionClient;
  kind: 'branch' | 'warehouse';
  items: Place[];
  branches: Branch[];
  countries: CountryCode[];
  reload: () => void;
}) {
  const [form, setForm] = useState({
    countryCode: countries[0] ?? ('LK' as CountryCode),
    code: '',
    name: '',
    address: '',
    branchId: '',
  });
  const { busy, error, run } = useAction();
  const title = kind === 'branch' ? 'Branches' : 'Warehouses';
  const select =
    'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {items.length === 0 ? (
        <EmptyState title={`No ${title.toLowerCase()} yet`} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <p className="font-medium">{item.name}</p>
                <p className="text-sm text-muted">
                  {COUNTRY_NAMES[item.countryCode]} ·{' '}
                  <span dir="ltr">{item.code}</span>
                  {kind === 'warehouse' && (item as Warehouse).branchId
                    ? ` · supplies ${branches.find((b) => b.id === (item as Warehouse).branchId)?.name ?? 'a branch'}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={item.isEnabled ? 'success' : 'neutral'}>
                  {item.isEnabled ? 'In use' : 'Not in use'}
                </Badge>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.call((api) =>
                        kind === 'branch'
                          ? api.updateBranch(item.id, {
                              isEnabled: !item.isEnabled,
                            })
                          : api.updateWarehouse(item.id, {
                              isEnabled: !item.isEnabled,
                            }),
                      );
                      reload();
                    })
                  }
                >
                  {item.isEnabled ? 'Stop using' : 'Use again'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        className="grid gap-3 rounded-xl bg-surface-muted p-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const base = {
              countryCode: form.countryCode,
              code: form.code,
              name: form.name,
              ...(form.address && { address: form.address }),
              isEnabled: true,
            };
            await client.call((api) =>
              kind === 'branch'
                ? api.createBranch(base)
                : api.createWarehouse({
                    ...base,
                    ...(form.branchId && { branchId: form.branchId }),
                  }),
            );
            setForm({ ...form, code: '', name: '', address: '', branchId: '' });
            reload();
          });
        }}
      >
        <h3 className="font-semibold sm:col-span-2">
          Add a {kind === 'branch' ? 'branch' : 'warehouse'}
        </h3>
        {countries.length > 1 ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Country
            <select
              className={select}
              value={form.countryCode}
              onChange={(e) =>
                setForm({
                  ...form,
                  countryCode: e.target.value as CountryCode,
                  branchId: '',
                })
              }
            >
              {countries.map((code) => (
                <option key={code} value={code}>
                  {COUNTRY_NAMES[code]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <TextField
          label="Name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Short code"
          required
          hint="Letters, digits and dashes, such as kandy-main"
          dir="ltr"
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
        />
        <TextField
          label="Address (optional)"
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
        {kind === 'warehouse' ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Supplies branch (optional)
            <select
              className={select}
              value={form.branchId}
              onChange={(e) => setForm({ ...form, branchId: e.target.value })}
            >
              <option value="">None</option>
              {branches
                .filter((b) => b.countryCode === form.countryCode)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving' : 'Add'}
          </Button>
        </div>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

/** Markets, branches and warehouses. The group admin also sees the organization. */
export function SetupView({
  client,
  user,
  scope,
  countries,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
  countries: CountryCode[];
}) {
  const setup = useLoad(`setup-${user.id}`, () =>
    client.call((api) => api.setup()),
  );
  const group = user.roles.some((r) => r.role === 'super_admin');

  if (!setup.data) {
    return setup.error ? (
      <Alert tone="error" title={setup.error} />
    ) : (
      <Spinner label="Loading the setup" />
    );
  }
  const shown = <T extends { countryCode: CountryCode }>(list: T[]) =>
    list.filter((i) => scope === 'all' || i.countryCode === scope);
  const adminCountries = countries.filter(
    (c) => scope === 'all' || c === scope,
  );

  return (
    <div className="flex flex-col gap-5">
      {group ? (
        <Organization
          key={setup.data.organization.name}
          client={client}
          name={setup.data.organization.name}
          reload={setup.reload}
        />
      ) : null}
      <Markets
        client={client}
        markets={shown(setup.data.markets)}
        editable={group}
        reload={setup.reload}
      />
      <Locations
        client={client}
        kind="branch"
        items={shown(setup.data.branches)}
        branches={setup.data.branches}
        countries={adminCountries.length > 0 ? adminCountries : countries}
        reload={setup.reload}
      />
      <Locations
        client={client}
        kind="warehouse"
        items={shown(setup.data.warehouses)}
        branches={setup.data.branches}
        countries={adminCountries.length > 0 ? adminCountries : countries}
        reload={setup.reload}
      />
      <ZonesSection
        client={client}
        userId={user.id}
        countries={adminCountries.length > 0 ? adminCountries : countries}
        warehouses={setup.data.warehouses}
      />
    </div>
  );
}
