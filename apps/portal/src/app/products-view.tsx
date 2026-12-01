'use client';

import {
  type CountryCode,
  type CurrencyCode,
  type StockItem,
  type Taxonomy,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Drawer,
  EmptyState,
  formatMoney,
  Icon,
  parseMoney,
  ProductImage,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import {
  AddOffer,
  categoryChoices,
  DetailsFields,
  detailsForCreate,
  detailsForUpdate,
  detailsOf,
  emptyDetails,
  PriceHistory,
  type DetailsForm,
} from './product-parts';
import { COUNTRY_NAMES, imageUrl, type Scope } from './portal-shared';

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const CURRENCY: Record<CountryCode, CurrencyCode> = { LK: 'LKR', QA: 'QAR' };

interface Group {
  productId: string;
  name: string;
  nameAr: string;
  sku: string;
  category: string;
  unit: string;
  imagePath?: string;
  /** Carries the shared details of the product. */
  details: StockItem;
  markets: StockItem[];
}

function group(items: StockItem[]): Group[] {
  const byProduct = new Map<string, Group>();
  for (const item of items) {
    const existing = byProduct.get(item.productId);
    if (existing) existing.markets.push(item);
    else {
      byProduct.set(item.productId, {
        productId: item.productId,
        name: item.name,
        nameAr: item.nameAr,
        sku: item.sku,
        category: item.category,
        unit: item.unit,
        imagePath: item.imagePath,
        details: item,
        markets: [item],
      });
    }
  }
  return [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function ProductsView({
  client,
  userId,
  scope,
  countries,
  isSuperAdmin,
}: {
  client: SessionClient;
  userId: string;
  scope: Scope;
  countries: CountryCode[];
  isSuperAdmin: boolean;
}) {
  const stock = useLoad(
    `stock-${userId}`,
    () => client.call((api) => api.stock()),
    8_000,
  );
  const taxonomy = useLoad(`taxonomy-${userId}`, () =>
    client.call((api) => api.taxonomy()),
  );
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Group>();
  const [history, setHistory] = useState<StockItem>();
  const [offering, setOffering] = useState<{
    productId: string;
    country: CountryCode;
  }>();

  if (!stock.data) {
    return stock.error ? (
      <Alert tone="error" title={stock.error} />
    ) : (
      <Spinner label="Loading products" />
    );
  }
  const term = search.trim().toLowerCase();
  const products = group(
    stock.data.items.filter(
      (item) => scope === 'all' || item.countryCode === scope,
    ),
  ).filter((p) =>
    `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(term),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <TextField
            label="Search products"
            type="search"
            placeholder="Name, SKU or category"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button onClick={() => setAdding(true)}>
          {Icon.plus({ width: 16, height: 16 })} Add product
        </Button>
      </div>

      {products.length === 0 ? <EmptyState title="No products found" /> : null}
      <ul className="grid gap-3 lg:grid-cols-2">
        {products.map((product) => (
          <li key={product.productId}>
            <ProductCard
              client={client}
              product={product}
              canEdit={isSuperAdmin}
              edit={() => setEditing(product)}
              showHistory={setHistory}
              countries={countries}
              sellIn={(country) =>
                setOffering({ productId: product.productId, country })
              }
              reload={stock.reload}
            />
          </li>
        ))}
      </ul>

      <Drawer
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a product"
        side="center"
      >
        <AddProduct
          client={client}
          countries={countries}
          taxonomy={taxonomy.data}
          done={() => {
            setAdding(false);
            stock.reload();
          }}
        />
      </Drawer>

      <Drawer
        open={Boolean(editing)}
        onClose={() => setEditing(undefined)}
        title="Product details"
        side="center"
      >
        {editing ? (
          <EditProduct
            client={client}
            product={editing}
            taxonomy={taxonomy.data}
            done={() => {
              setEditing(undefined);
              stock.reload();
            }}
          />
        ) : null}
      </Drawer>

      <Drawer
        open={Boolean(history)}
        onClose={() => setHistory(undefined)}
        title="Price history"
        side="center"
      >
        {history ? <PriceHistory client={client} item={history} /> : null}
      </Drawer>

      <Drawer
        open={Boolean(offering)}
        onClose={() => setOffering(undefined)}
        title="Sell in another country"
        side="center"
      >
        {offering ? (
          <AddOffer
            client={client}
            productId={offering.productId}
            country={offering.country}
            done={() => {
              setOffering(undefined);
              stock.reload();
            }}
          />
        ) : null}
      </Drawer>
    </div>
  );
}

function ProductCard({
  client,
  product,
  canEdit,
  edit,
  showHistory,
  countries,
  sellIn,
  reload,
}: {
  client: SessionClient;
  product: Group;
  canEdit: boolean;
  edit: () => void;
  showHistory: (item: StockItem) => void;
  countries: CountryCode[];
  sellIn: (country: CountryCode) => void;
  reload: () => void;
}) {
  const action = useAction();

  return (
    <div className="flex h-full flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex gap-4">
        <ProductImage
          category={product.category}
          name={product.name}
          src={imageUrl(product.imagePath)}
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug">{product.name}</p>
          <p lang="ar" dir="rtl" className="text-sm text-muted">
            {product.nameAr}
          </p>
          <p className="text-sm text-muted">
            {product.sku} · {product.category} · {product.unit}
          </p>
        </div>
      </div>

      <ul className="flex flex-col gap-1 text-sm">
        {product.markets.map((market) => (
          <li key={market.id} className="flex flex-wrap justify-between gap-2">
            <span>{COUNTRY_NAMES[market.countryCode]}</span>
            <span className="text-muted">
              {formatMoney(market.price, market.currency)} · {market.available}{' '}
              free
            </span>
            <Badge tone={market.isAvailable ? 'success' : 'neutral'}>
              {market.isAvailable ? 'On sale' : 'Hidden'}
            </Badge>
            <button
              type="button"
              onClick={() => showHistory(market)}
              className="text-primary underline"
            >
              Prices
            </button>
          </li>
        ))}
      </ul>

      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <div className="mt-auto flex flex-wrap gap-2">
        <label
          className={`inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-semibold hover:border-primary hover:text-primary focus-within:outline-2 focus-within:outline-primary ${action.busy ? 'pointer-events-none opacity-50' : ''}`}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={action.busy}
            aria-label={`Photo for ${product.name}`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              void action.run(async () => {
                if (file.size > MAX_PHOTO_BYTES) {
                  throw new Error('too large');
                }
                await client.call((api) =>
                  api.uploadProductImage(product.productId, file),
                );
                reload();
              });
            }}
          />
          {action.busy
            ? 'Uploading…'
            : product.imagePath
              ? 'Change photo'
              : 'Add photo'}
        </label>
        {canEdit ? (
          <Button variant="ghost" size="sm" onClick={edit}>
            Edit details
          </Button>
        ) : null}
        {canEdit
          ? countries
              .filter((c) => !product.markets.some((m) => m.countryCode === c))
              .map((c) => (
                <Button
                  key={c}
                  variant="ghost"
                  size="sm"
                  onClick={() => sellIn(c)}
                >
                  Sell in {COUNTRY_NAMES[c]}
                </Button>
              ))
          : null}
      </div>
    </div>
  );
}

function AddProduct({
  client,
  countries,
  taxonomy,
  done,
}: {
  client: SessionClient;
  countries: CountryCode[];
  taxonomy: Taxonomy | undefined;
  done: () => void;
}) {
  const [form, setForm] = useState({
    sku: '',
    name: '',
    nameAr: '',
    category: '',
    unit: '',
  });
  const [details, setDetails] = useState<DetailsForm>(emptyDetails);
  const choices = categoryChoices(taxonomy);
  const [offers, setOffers] = useState(() =>
    Object.fromEntries(
      countries.map((c) => [
        c,
        { on: true, price: '', stock: '0', sale: true },
      ]),
    ),
  );
  const action = useAction();
  const [problem, setProblem] = useState<string>();
  const text = (name: 'sku' | 'name' | 'nameAr' | 'unit') => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });
  const offer = (code: CountryCode, change: Partial<(typeof offers)[string]>) =>
    setOffers({ ...offers, [code]: { ...offers[code]!, ...change } });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setProblem(undefined);
        const markets: {
          countryCode: CountryCode;
          price: number;
          stock: number;
          isAvailable: boolean;
        }[] = [];
        for (const code of countries) {
          const entry = offers[code]!;
          if (!entry.on) continue;
          const price = parseMoney(entry.price);
          if (!price) {
            return setProblem(
              `Enter a price for ${COUNTRY_NAMES[code]}, such as 12.50`,
            );
          }
          markets.push({
            countryCode: code,
            price,
            stock: Number(entry.stock) || 0,
            isAvailable: entry.sale,
          });
        }
        void action.run(async () => {
          await client.call((api) =>
            api.createProduct({
              ...form,
              category: form.category || choices[0]!,
              ...detailsForCreate(details),
              markets,
            }),
          );
          done();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="SKU"
          hint="Capitals, numbers and dashes"
          placeholder="RICE-5KG"
          required
          {...text('sku')}
        />
        <TextField label="Unit" placeholder="5 kg" required {...text('unit')} />
        <TextField label="Name" required {...text('name')} />
        <TextField label="Name in Arabic" required {...text('nameAr')} />
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Category
        <select
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
          value={form.category || choices[0]}
          onChange={(event) =>
            setForm({ ...form, category: event.target.value })
          }
        >
          {choices.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <DetailsFields
        taxonomy={taxonomy}
        value={details}
        onChange={setDetails}
      />

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-semibold text-muted">
          Where is it sold?
        </legend>
        {countries.map((code) => {
          const entry = offers[code]!;
          return (
            <div
              key={code}
              className="flex flex-col gap-3 rounded-xl border border-border p-3"
            >
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={entry.on}
                  onChange={(event) =>
                    offer(code, { on: event.target.checked })
                  }
                />
                Sell in {COUNTRY_NAMES[code]}
              </label>
              {entry.on ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <TextField
                    label={`Price (${CURRENCY[code]})`}
                    inputMode="decimal"
                    value={entry.price}
                    onChange={(event) =>
                      offer(code, { price: event.target.value })
                    }
                  />
                  <TextField
                    label="Opening stock"
                    inputMode="numeric"
                    value={entry.stock}
                    onChange={(event) =>
                      offer(code, { stock: event.target.value })
                    }
                  />
                  <label className="flex items-center gap-2 self-end pb-3 text-sm">
                    <input
                      type="checkbox"
                      checked={entry.sale}
                      onChange={(event) =>
                        offer(code, { sale: event.target.checked })
                      }
                    />
                    On sale now
                  </label>
                </div>
              ) : null}
            </div>
          );
        })}
      </fieldset>

      {problem ? <Alert tone="error" title={problem} /> : null}
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <Button type="submit" size="lg" disabled={action.busy}>
        {action.busy ? 'Saving…' : 'Add product'}
      </Button>
      <p className="text-sm text-muted">
        You can add the photo after the product is saved.
      </p>
    </form>
  );
}

function EditProduct({
  client,
  product,
  taxonomy,
  done,
}: {
  client: SessionClient;
  product: Group;
  taxonomy: Taxonomy | undefined;
  done: () => void;
}) {
  const [form, setForm] = useState({
    name: product.name,
    nameAr: product.nameAr,
    category: product.category,
    unit: product.unit,
  });
  const [details, setDetails] = useState<DetailsForm>(
    detailsOf(product.details),
  );
  const choices = categoryChoices(taxonomy, product.category);
  const action = useAction();
  const text = (name: 'name' | 'nameAr' | 'unit') => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          await client.call((api) =>
            api.updateProduct(product.productId, {
              ...form,
              ...detailsForUpdate(details),
            }),
          );
          done();
        });
      }}
    >
      <p className="text-sm text-muted">
        These details are shared by every country. SKU {product.sku} cannot be
        changed.
      </p>
      <TextField label="Name" required {...text('name')} />
      <TextField label="Name in Arabic" required {...text('nameAr')} />
      <TextField label="Unit" required {...text('unit')} />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Category
        <select
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
          value={form.category}
          onChange={(event) =>
            setForm({ ...form, category: event.target.value })
          }
        >
          {choices.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <DetailsFields
        taxonomy={taxonomy}
        value={details}
        onChange={setDetails}
      />
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <Button type="submit" size="lg" disabled={action.busy}>
        {action.busy ? 'Saving…' : 'Save details'}
      </Button>
    </form>
  );
}
