'use client';

import type { StockItem } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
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

export function StockView({
  client,
  userId,
  scope,
}: {
  client: SessionClient;
  userId: string;
  scope: Scope;
}) {
  const stock = useLoad(
    `stock-${userId}`,
    () => client.call((api) => api.stock()),
    8_000,
  );
  const [search, setSearch] = useState('');

  if (!stock.data) {
    return stock.error ? (
      <Alert tone="error" title={stock.error} />
    ) : (
      <Spinner label="Loading stock" />
    );
  }
  const term = search.trim().toLowerCase();
  const items = stock.data.items.filter(
    (item) =>
      (scope === 'all' || item.countryCode === scope) &&
      `${item.name} ${item.sku}`.toLowerCase().includes(term),
  );

  return (
    <div className="flex flex-col gap-4">
      <TextField
        label="Search products"
        type="search"
        placeholder="Name or SKU"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {items.length === 0 ? <EmptyState title="No products found" /> : null}
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id}>
            <StockRow client={client} item={item} reload={stock.reload} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function StockRow({
  client,
  item,
  reload,
}: {
  client: SessionClient;
  item: StockItem;
  reload: () => void;
}) {
  const [price, setPrice] = useState<string>();
  const [received, setReceived] = useState('');
  const action = useAction();
  const save = (change: Parameters<SessionClient['api']['updateStock']>[1]) =>
    action.run(async () => {
      await client.call((api) => api.updateStock(item.id, change));
      setPrice(undefined);
      setReceived('');
      reload();
    });
  const newPrice = price === undefined ? undefined : parseMoney(price);
  const change = /^-?\d+$/.test(received) ? Number(received) : 0;

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{item.name}</p>
          <p className="text-sm text-muted">
            {COUNTRY_NAMES[item.countryCode]} · {item.sku}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {item.available <= 5 && item.isAvailable ? (
            <Badge tone="warning">Low stock</Badge>
          ) : null}
          <Badge tone={item.isAvailable ? 'success' : 'neutral'}>
            {item.isAvailable ? 'On sale' : 'Hidden'}
          </Badge>
        </div>
      </div>
      <p className="mt-2 text-sm text-muted">
        {formatMoney(item.price, item.currency)} ·{' '}
        <strong className="text-text">{item.available}</strong> free ·{' '}
        {item.reserved} held for orders
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr_auto_auto]">
        <TextField
          label={`Price (${item.currency})`}
          inputMode="decimal"
          value={price ?? moneyInput(item.price)}
          onChange={(event) => setPrice(event.target.value)}
        />
        <Button
          variant="secondary"
          className="self-end"
          disabled={action.busy || !newPrice}
          onClick={() => void save({ price: newPrice })}
        >
          Save price
        </Button>
        <TextField
          label="Add or remove stock"
          inputMode="numeric"
          placeholder="10 or -2"
          value={received}
          onChange={(event) => setReceived(event.target.value)}
        />
        <Button
          variant="secondary"
          className="self-end"
          disabled={action.busy || change === 0}
          onClick={() =>
            void save({
              stockChange: change,
              reason: change > 0 ? 'stock received' : 'stock removed',
            })
          }
        >
          Update stock
        </Button>
        <Button
          variant="ghost"
          className="self-end"
          disabled={action.busy}
          onClick={() => void save({ isAvailable: !item.isAvailable })}
        >
          {item.isAvailable ? 'Hide' : 'Put on sale'}
        </Button>
      </div>
      {action.error ? (
        <div className="mt-3">
          <Alert tone="error" title={action.error} />
        </div>
      ) : null}
    </div>
  );
}
