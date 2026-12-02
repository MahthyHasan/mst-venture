'use client';

import type {
  CountryCode,
  CurrencyCode,
  StockItem,
  Taxonomy,
} from '@mst/contracts';
import {
  Alert,
  Button,
  formatMoney,
  formatTime,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES } from './portal-shared';

const CURRENCY: Record<CountryCode, CurrencyCode> = { LK: 'LKR', QA: 'QAR' };

/** The details of a product besides its name, as typed in a form. */
export interface DetailsForm {
  description: string;
  descriptionAr: string;
  brandId: string;
  taxCategoryId: string;
  isPerishable: boolean;
  isVariableWeight: boolean;
  barcode: string;
  unitWeightGrams: string;
  variantGroup: string;
  variantLabel: string;
}

export const emptyDetails: DetailsForm = {
  description: '',
  descriptionAr: '',
  brandId: '',
  taxCategoryId: '',
  isPerishable: false,
  isVariableWeight: false,
  barcode: '',
  unitWeightGrams: '',
  variantGroup: '',
  variantLabel: '',
};

export const detailsOf = (item: StockItem): DetailsForm => ({
  description: item.description ?? '',
  descriptionAr: item.descriptionAr ?? '',
  brandId: item.brandId ?? '',
  taxCategoryId: item.taxCategoryId ?? '',
  isPerishable: item.isPerishable ?? false,
  isVariableWeight: item.isVariableWeight ?? false,
  barcode: item.barcode ?? '',
  unitWeightGrams: item.unitWeightGrams ? String(item.unitWeightGrams) : '',
  variantGroup: item.variantGroup ?? '',
  variantLabel: item.variantLabel ?? '',
});

/** For a new product: only what was filled in. */
export const detailsForCreate = (d: DetailsForm) => ({
  ...(d.description.trim() && { description: d.description.trim() }),
  ...(d.descriptionAr.trim() && { descriptionAr: d.descriptionAr.trim() }),
  ...(d.brandId && { brandId: d.brandId }),
  ...(d.taxCategoryId && { taxCategoryId: d.taxCategoryId }),
  isPerishable: d.isPerishable,
  isVariableWeight: d.isVariableWeight,
  ...(d.barcode.trim() && { barcode: d.barcode.trim() }),
  ...(Number(d.unitWeightGrams) > 0 && {
    unitWeightGrams: Number(d.unitWeightGrams),
  }),
  ...(d.variantGroup.trim() && { variantGroup: d.variantGroup.trim() }),
  ...(d.variantLabel.trim() && { variantLabel: d.variantLabel.trim() }),
});

/** For a change: an empty text clears the detail. */
export const detailsForUpdate = (d: DetailsForm) => ({
  description: d.description.trim() || null,
  descriptionAr: d.descriptionAr.trim() || null,
  brandId: d.brandId || null,
  taxCategoryId: d.taxCategoryId || null,
  isPerishable: d.isPerishable,
  isVariableWeight: d.isVariableWeight,
  barcode: d.barcode.trim() || null,
  unitWeightGrams:
    Number(d.unitWeightGrams) > 0 ? Number(d.unitWeightGrams) : null,
  variantGroup: d.variantGroup.trim() || null,
  variantLabel: d.variantLabel.trim() || null,
});

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

/** Category choices: the active ones, plus the product's own if it was switched off. */
export function categoryChoices(
  taxonomy: Taxonomy | undefined,
  current?: string,
) {
  const names = (taxonomy?.categories ?? [])
    .filter((c) => c.isActive)
    .map((c) => c.name);
  return current && !names.includes(current) ? [current, ...names] : names;
}

export function DetailsFields({
  taxonomy,
  value,
  onChange,
}: {
  taxonomy: Taxonomy | undefined;
  value: DetailsForm;
  onChange: (next: DetailsForm) => void;
}) {
  const set = <K extends keyof DetailsForm>(key: K, next: DetailsForm[K]) =>
    onChange({ ...value, [key]: next });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Brand (optional)
          <select
            className={select}
            value={value.brandId}
            onChange={(e) => set('brandId', e.target.value)}
          >
            <option value="">No brand</option>
            {taxonomy?.brands
              .filter((b) => b.isActive || b.id === value.brandId)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Tax category (optional)
          <select
            className={select}
            value={value.taxCategoryId}
            onChange={(e) => set('taxCategoryId', e.target.value)}
          >
            <option value="">Not taxed</option>
            {taxonomy?.taxCategories.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Description (optional)
        <textarea
          rows={2}
          maxLength={1000}
          className="rounded-xl border border-border bg-surface p-3 text-base"
          value={value.description}
          onChange={(e) => set('description', e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Description in Arabic (optional)
        <textarea
          rows={2}
          lang="ar"
          dir="rtl"
          maxLength={1000}
          className="rounded-xl border border-border bg-surface p-3 text-base"
          value={value.descriptionAr}
          onChange={(e) => set('descriptionAr', e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Variant group (optional)"
          hint="Products with the same group are options of one item, such as sizes"
          value={value.variantGroup}
          onChange={(e) => set('variantGroup', e.target.value)}
        />
        <TextField
          label="Variant label"
          hint="Shown on the option, such as 1 kg"
          value={value.variantLabel}
          onChange={(e) => set('variantLabel', e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-6 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={value.isPerishable}
            onChange={(e) => set('isPerishable', e.target.checked)}
          />
          Perishable
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={value.isVariableWeight}
            onChange={(e) => set('isVariableWeight', e.target.checked)}
          />
          Sold by weight
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Barcode (optional)"
          dir="ltr"
          hint="Scanned when picking"
          value={value.barcode}
          onChange={(e) => set('barcode', e.target.value)}
        />
        {value.isVariableWeight ? (
          <TextField
            label="Weight of one unit (grams)"
            inputMode="numeric"
            hint="Needed to charge for what is weighed"
            value={value.unitWeightGrams}
            onChange={(e) => set('unitWeightGrams', e.target.value)}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Every price a product has had in one country, newest first. */
export function PriceHistory({
  client,
  item,
}: {
  client: SessionClient;
  item: StockItem;
}) {
  const history = useLoad(`prices-${item.id}`, () =>
    client.call((api) => api.priceHistory(item.id)),
  );
  if (!history.data) {
    return history.error ? (
      <Alert tone="error" title={history.error} />
    ) : (
      <Spinner label="Loading prices" />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {item.name} in {COUNTRY_NAMES[item.countryCode]}. Prices are never
        changed after the fact; each change adds a line.
      </p>
      <ol className="flex flex-col divide-y divide-border rounded-xl border border-border">
        {history.data.changes.map((change) => (
          <li
            key={change.at}
            className="flex flex-wrap items-center justify-between gap-2 p-3"
          >
            <div>
              <p className="font-semibold">
                {formatMoney(change.price, change.currency)}
                {change.previousPrice !== undefined ? (
                  <span className="ms-2 text-sm font-normal text-muted">
                    was {formatMoney(change.previousPrice, change.currency)}
                  </span>
                ) : null}
              </p>
              <p className="text-sm text-muted">
                {change.actorName ?? 'System'}
                {change.reason ? ` · ${change.reason}` : ''}
              </p>
            </div>
            <p className="text-sm text-muted">
              {formatTime(
                change.at,
                item.countryCode === 'LK' ? 'Asia/Colombo' : 'Asia/Qatar',
              )}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Sells a product in one more country. */
export function AddOffer({
  client,
  productId,
  country,
  done,
}: {
  client: SessionClient;
  productId: string;
  country: CountryCode;
  done: () => void;
}) {
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('0');
  const [onSale, setOnSale] = useState(true);
  const action = useAction();
  const [problem, setProblem] = useState<string>();

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const minor = parseMoney(price);
        if (!minor) return setProblem('Enter a price, such as 12.50');
        setProblem(undefined);
        void action.run(async () => {
          await client.call((api) =>
            api.addMarketOffer(productId, {
              countryCode: country,
              price: minor,
              stock: Number(stock) || 0,
              isAvailable: onSale,
            }),
          );
          done();
        });
      }}
    >
      <TextField
        label={`Price (${CURRENCY[country]})`}
        inputMode="decimal"
        required
        value={price}
        onChange={(e) => setPrice(e.target.value)}
      />
      <TextField
        label="Opening stock"
        inputMode="numeric"
        value={stock}
        onChange={(e) => setStock(e.target.value)}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={onSale}
          onChange={(e) => setOnSale(e.target.checked)}
        />
        On sale now
      </label>
      {problem ? <Alert tone="error" title={problem} /> : null}
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <Button type="submit" disabled={action.busy}>
        {action.busy ? 'Saving' : `Sell in ${COUNTRY_NAMES[country]}`}
      </Button>
    </form>
  );
}
