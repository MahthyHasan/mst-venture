'use client';

import type {
  Brand,
  Category,
  CountryCode,
  ImportReport,
  Taxonomy,
  User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES } from './portal-shared';

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

function Categories({
  client,
  categories,
  reload,
}: {
  client: SessionClient;
  categories: Category[];
  reload: () => void;
}) {
  const [form, setForm] = useState({
    slug: '',
    name: '',
    nameAr: '',
    parentId: '',
  });
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    nameAr: string;
  }>();
  const top = categories.filter((c) => !c.parentId);

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Categories</h2>
      <ul className="flex flex-col divide-y divide-border">
        {categories.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div className={c.parentId ? 'ps-6' : ''}>
              <p className="font-medium">
                {c.name}{' '}
                {c.nameAr ? (
                  <span lang="ar" dir="rtl" className="text-sm text-muted">
                    {c.nameAr}
                  </span>
                ) : (
                  <Badge tone="warning">No Arabic name</Badge>
                )}
              </p>
              <p className="text-sm text-muted" dir="ltr">
                {c.slug}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={c.isActive ? 'success' : 'neutral'}>
                {c.isActive ? 'In use' : 'Switched off'}
              </Badge>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setEditing({ id: c.id, name: c.name, nameAr: c.nameAr ?? '' })
                }
              >
                Rename
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) =>
                      api.updateCategory(c.id, { isActive: !c.isActive }),
                    );
                    reload();
                  })
                }
              >
                {c.isActive ? 'Switch off' : 'Switch on'}
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {editing ? (
        <form
          className="grid gap-3 rounded-xl bg-surface-muted p-3 sm:grid-cols-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.updateCategory(editing.id, {
                  name: editing.name,
                  nameAr: editing.nameAr.trim() || null,
                }),
              );
              setEditing(undefined);
              reload();
            });
          }}
        >
          <TextField
            label="Name"
            required
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          <TextField
            label="Name in Arabic"
            dir="rtl"
            value={editing.nameAr}
            onChange={(e) => setEditing({ ...editing, nameAr: e.target.value })}
          />
          <div className="flex items-end gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(undefined)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      <form
        className="grid gap-3 rounded-xl bg-surface-muted p-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await client.call((api) =>
              api.createCategory({
                slug: form.slug,
                name: form.name,
                ...(form.nameAr && { nameAr: form.nameAr }),
                ...(form.parentId && { parentId: form.parentId }),
                sortOrder: categories.length,
                isActive: true,
              }),
            );
            setForm({ slug: '', name: '', nameAr: '', parentId: '' });
            reload();
          });
        }}
      >
        <h3 className="font-semibold sm:col-span-2">Add a category</h3>
        <TextField
          label="Name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Name in Arabic"
          dir="rtl"
          value={form.nameAr}
          onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
        />
        <TextField
          label="Short code"
          required
          hint="Letters, digits and dashes"
          dir="ltr"
          value={form.slug}
          onChange={(e) => setForm({ ...form, slug: e.target.value })}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Inside (optional)
          <select
            className={select}
            value={form.parentId}
            onChange={(e) => setForm({ ...form, parentId: e.target.value })}
          >
            <option value="">Top level</option>
            {top.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            Add category
          </Button>
        </div>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

function Brands({
  client,
  brands,
  reload,
}: {
  client: SessionClient;
  brands: Brand[];
  reload: () => void;
}) {
  const [form, setForm] = useState({ slug: '', name: '', nameAr: '' });
  const { busy, error, run } = useAction();
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Brands</h2>
      {brands.length === 0 ? (
        <EmptyState title="No brands yet" />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {brands.map((b) => (
            <li
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <p className="font-medium">
                {b.name}{' '}
                {b.nameAr ? (
                  <span lang="ar" dir="rtl" className="text-sm text-muted">
                    {b.nameAr}
                  </span>
                ) : null}
              </p>
              <div className="flex items-center gap-2">
                <Badge tone={b.isActive ? 'success' : 'neutral'}>
                  {b.isActive ? 'In use' : 'Switched off'}
                </Badge>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.call((api) =>
                        api.updateBrand(b.id, { isActive: !b.isActive }),
                      );
                      reload();
                    })
                  }
                >
                  {b.isActive ? 'Switch off' : 'Switch on'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-3 rounded-xl bg-surface-muted p-3 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await client.call((api) =>
              api.createBrand({
                slug: form.slug,
                name: form.name,
                ...(form.nameAr && { nameAr: form.nameAr }),
                isActive: true,
              }),
            );
            setForm({ slug: '', name: '', nameAr: '' });
            reload();
          });
        }}
      >
        <TextField
          label="Brand name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Name in Arabic"
          dir="rtl"
          value={form.nameAr}
          onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
        />
        <TextField
          label="Short code"
          required
          dir="ltr"
          value={form.slug}
          onChange={(e) => setForm({ ...form, slug: e.target.value })}
        />
        <div className="sm:col-span-3">
          <Button type="submit" disabled={busy}>
            Add brand
          </Button>
        </div>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

function RateRow({
  client,
  taxCategoryId,
  country,
  current,
  reload,
}: {
  client: SessionClient;
  taxCategoryId: string;
  country: CountryCode;
  current?: { rateBps: number; mode: 'inclusive' | 'exclusive' };
  reload: () => void;
}) {
  const [percent, setPercent] = useState(
    current ? String(current.rateBps / 100) : '0',
  );
  const [mode, setMode] = useState<'inclusive' | 'exclusive'>(
    current?.mode ?? 'inclusive',
  );
  const { busy, error, run } = useAction();
  // Percentages are typed as 15 or 7.5, and kept as basis points.
  const bps = /^\d{1,3}(\.\d{1,2})?$/.test(percent)
    ? Math.round(Number(percent) * 100)
    : undefined;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <span className="w-28 pb-3 text-sm font-medium">
        {COUNTRY_NAMES[country]}
      </span>
      <TextField
        label="Rate (%)"
        inputMode="decimal"
        value={percent}
        error={bps === undefined || bps > 10_000 ? 'Enter 0 to 100' : undefined}
        onChange={(e) => setPercent(e.target.value)}
      />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        How
        <select
          className={select}
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="inclusive">Included in the price</option>
          <option value="exclusive">Added on top</option>
        </select>
      </label>
      <Button
        size="sm"
        disabled={busy || bps === undefined || bps > 10_000}
        onClick={() =>
          void run(async () => {
            await client.call((api) =>
              api.setTaxRate({
                taxCategoryId,
                countryCode: country,
                rateBps: bps!,
                mode,
              }),
            );
            reload();
          })
        }
      >
        Save
      </Button>
      {error ? <Alert tone="error" title={error} /> : null}
    </div>
  );
}

function Tax({
  client,
  taxonomy,
  reload,
}: {
  client: SessionClient;
  taxonomy: Taxonomy;
  reload: () => void;
}) {
  const [form, setForm] = useState({ code: '', name: '' });
  const { busy, error, run } = useAction();
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-lg font-bold">Tax</h2>
      <p className="text-sm text-muted">
        Set the tax of each category in each country. Until a rate is set,
        nothing in that category is taxed. Rates that finance and the law
        require should be confirmed with your advisers.
      </p>
      {taxonomy.taxCategories.map((category) => (
        <div
          key={category.id}
          className="flex flex-col gap-2 rounded-xl border border-border p-3"
        >
          <h3 className="font-semibold">{category.name}</h3>
          {(['LK', 'QA'] as const).map((country) => (
            <RateRow
              key={`${category.id}-${country}`}
              client={client}
              taxCategoryId={category.id}
              country={country}
              current={taxonomy.taxRates.find(
                (r) =>
                  r.taxCategoryId === category.id && r.countryCode === country,
              )}
              reload={reload}
            />
          ))}
        </div>
      ))}
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl bg-surface-muted p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await client.call((api) => api.createTaxCategory(form));
            setForm({ code: '', name: '' });
            reload();
          });
        }}
      >
        <TextField
          label="New tax category"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Short code"
          required
          dir="ltr"
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
        />
        <Button type="submit" disabled={busy}>
          Add
        </Button>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

function Translations({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const missing = useLoad(`translations-${userId}`, () =>
    client.call((api) => api.missingTranslations()),
  );
  if (!missing.data) {
    return missing.error ? (
      <Alert tone="error" title={missing.error} />
    ) : (
      <Spinner label="Checking translations" />
    );
  }
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Arabic texts still missing</h2>
      <p className="text-sm text-muted">
        Until an Arabic text is written, shoppers see the English one.
      </p>
      {missing.data.items.length === 0 ? (
        <EmptyState title="Everything has an Arabic text" />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {missing.data.items.map((item) => (
            <li
              key={`${item.kind}-${item.id}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <p className="font-medium">
                {item.name}{' '}
                <span className="text-sm text-muted">({item.kind})</span>
              </p>
              <div className="flex gap-2">
                {item.missing.map((field) => (
                  <Badge key={field} tone="warning">
                    {field === 'name' ? 'Name' : 'Description'}
                  </Badge>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const ACTION_TONE = {
  create: 'success',
  update: 'warning',
  unchanged: 'neutral',
  error: 'error',
} as const;

function Import({ client }: { client: SessionClient }) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [report, setReport] = useState<ImportReport>();
  const { busy, error, run } = useAction();

  const send = (apply: boolean) =>
    void run(async () => {
      setReport(await client.call((api) => api.importProducts({ csv, apply })));
    });

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Import products</h2>
      <p className="text-sm text-muted">
        Save your spreadsheet as CSV with the columns{' '}
        <span dir="ltr" className="font-mono text-xs">
          sku, name, name_ar, category, unit, brand, description,
          description_ar, country, price, stock, available
        </span>
        . Preview first: nothing changes until you import. Running the same file
        again changes nothing. Prices are typed like 1650.00. Stock only opens a
        new offer and never changes an existing one. Up to 500 rows.
      </p>
      <label className="flex min-h-11 w-fit cursor-pointer items-center rounded-xl border border-border bg-surface px-4 font-semibold hover:border-primary">
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setFileName(file.name);
            setReport(undefined);
            void file.text().then(setCsv);
          }}
        />
        {fileName ?? 'Choose a CSV file'}
      </label>
      <div className="flex gap-3">
        <Button
          variant="secondary"
          disabled={busy || !csv}
          onClick={() => send(false)}
        >
          Preview
        </Button>
        <Button
          disabled={
            busy ||
            !csv ||
            !report ||
            report.applied ||
            report.summary.error === report.rows.length
          }
          onClick={() => send(true)}
        >
          Import
        </Button>
      </div>
      {error ? <Alert tone="error" title={error} /> : null}
      {report ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">
            {report.applied ? 'Imported: ' : 'Preview: '}
            {report.summary.create} new, {report.summary.update} changed,{' '}
            {report.summary.unchanged} unchanged, {report.summary.error} with
            problems
          </p>
          <ul className="max-h-96 overflow-auto rounded-xl border border-border">
            {report.rows.map((row) => (
              <li
                key={row.line}
                className="flex flex-wrap items-start gap-3 border-b border-border p-2 text-sm last:border-b-0"
              >
                <span className="w-14 text-muted">Line {row.line}</span>
                <Badge tone={ACTION_TONE[row.action]}>{row.action}</Badge>
                <span dir="ltr" className="font-mono">
                  {row.sku ?? ''} {row.country ?? ''}
                </span>
                <span className="text-muted">{row.messages.join(' ')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

const TABS = [
  ['categories', 'Categories and brands'],
  ['tax', 'Tax'],
  ['import', 'Import'],
  ['translations', 'Translations'],
] as const;
type Tab = (typeof TABS)[number][0];

/**
 * Categories, brands, tax rules, product import and translations. The group
 * admin manages all of it; a country admin sees what still needs translating.
 */
export function CatalogView({
  client,
  user,
}: {
  client: SessionClient;
  user: User;
}) {
  const group = user.roles.some((r) => r.role === 'super_admin');
  const [tab, setTab] = useState<Tab>(group ? 'categories' : 'translations');
  const taxonomy = useLoad(`catalog-${user.id}`, () =>
    client.call((api) => api.taxonomy()),
  );
  const tabs = TABS.filter(([id]) => group || id === 'translations');

  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Catalog"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 border-b-2 py-3 font-medium whitespace-nowrap ${tab === id ? 'border-primary text-primary' : 'border-transparent hover:text-primary'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'translations' ? (
        <Translations client={client} userId={user.id} />
      ) : !taxonomy.data ? (
        taxonomy.error ? (
          <Alert tone="error" title={taxonomy.error} />
        ) : (
          <Spinner label="Loading" />
        )
      ) : tab === 'categories' ? (
        <>
          <Categories
            client={client}
            categories={taxonomy.data.categories}
            reload={taxonomy.reload}
          />
          <Brands
            client={client}
            brands={taxonomy.data.brands}
            reload={taxonomy.reload}
          />
        </>
      ) : tab === 'tax' ? (
        <Tax
          client={client}
          taxonomy={taxonomy.data}
          reload={taxonomy.reload}
        />
      ) : (
        <Import client={client} />
      )}
    </div>
  );
}
