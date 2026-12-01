'use client';

import type { Product } from '@mst/contracts';
import { EmptyState, Icon, parseMoney } from '@mst/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NeedsDestination, Page, ProductCard, ProductsLoading } from './parts';
import { useStore } from './store';

const PAGE_SIZE = 12;
const SORTS = {
  featured: 'Featured',
  'price-asc': 'Price: low to high',
  'price-desc': 'Price: high to low',
  name: 'Name: A to Z',
} as const;
type Sort = keyof typeof SORTS;

const sorters: Record<Sort, (a: Product, b: Product) => number> = {
  featured: () => 0,
  'price-asc': (a, b) => a.price - b.price,
  'price-desc': (a, b) => b.price - a.price,
  name: (a, b) => a.name.localeCompare(b.name),
};

/** The shop: filters on the side, sorting on top, a page of products. */
export function ShopView({ pathCategory }: { pathCategory?: string } = {}) {
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // A category page names its category in the address; the shop uses ?category=.
  const category = pathCategory ?? params.get('category') ?? 'All';
  // Everything chosen here lives in the address too, so a refresh, a shared
  // link and the back button all keep the same view.
  const [sort, setSort] = useState<Sort>(() => {
    const value = params.get('sort');
    return value && value in SORTS ? (value as Sort) : 'featured';
  });
  const [layout, setLayout] = useState<'grid-3' | 'grid-4' | 'list'>(() => {
    const value = params.get('view');
    return value === 'grid-3' || value === 'list' ? value : 'grid-4';
  });
  const [min, setMin] = useState(() => params.get('min') ?? '');
  const [max, setMax] = useState(() => params.get('max') ?? '');
  const [inStock, setInStock] = useState(() => params.get('stock') === '1');
  const [page, setPage] = useState(() =>
    Math.max(1, Number(params.get('page')) || 1),
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const firstSync = useRef(true);

  // The search box lives in the header; its text comes in from the address once.
  const { setSearch } = store;
  useEffect(() => {
    const q = params.get('q');
    if (q) setSearch(q);
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { products, search } = store;
  const currency = products[0]?.currency;
  const term = search.trim().toLowerCase();
  const low = min ? parseMoney(min) : undefined;
  const high = max ? parseMoney(max) : undefined;

  const matching = useMemo(
    () =>
      products.filter(
        (p) =>
          `${p.name} ${p.nameAr} ${p.category}`.toLowerCase().includes(term) &&
          (low === undefined || p.price >= low) &&
          (high === undefined || p.price <= high) &&
          (!inStock || p.inStock > 0),
      ),
    [products, term, low, high, inStock],
  );
  const found = useMemo(
    () =>
      matching
        .filter((p) => category === 'All' || p.category === category)
        .toSorted(sorters[sort]),
    [matching, category, sort],
  );

  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = found.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  // Writes the view into the address whenever it changes.
  const query = useMemo(() => {
    const next = new URLSearchParams();
    if (!pathCategory && category !== 'All') next.set('category', category);
    if (store.search.trim()) next.set('q', store.search.trim());
    if (sort !== 'featured') next.set('sort', sort);
    if (layout !== 'grid-4') next.set('view', layout);
    if (min) next.set('min', min);
    if (max) next.set('max', max);
    if (inStock) next.set('stock', '1');
    if (page > 1) next.set('page', String(page));
    return next.toString();
  }, [
    pathCategory,
    category,
    store.search,
    sort,
    layout,
    min,
    max,
    inStock,
    page,
  ]);
  useEffect(() => {
    // The first run would erase the search typed in the address before it
    // has reached the search box.
    if (firstSync.current) {
      firstSync.current = false;
      return;
    }
    if (query !== params.toString()) {
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    }
  }, [query, params, pathname, router]);

  const pickCategory = (name: string) => {
    setPage(1);
    router.push(
      name === 'All' ? '/shop' : `/category/${encodeURIComponent(name)}`,
    );
  };
  const clear = () => {
    setMin('');
    setMax('');
    setInStock(false);
    store.setSearch('');
    setPage(1);
    router.replace(pathCategory ? pathname : '/shop');
  };
  const filtered = Boolean(min || max || inStock || term || category !== 'All');

  const count = (name: string) =>
    name === 'All'
      ? matching.length
      : matching.filter((p) => p.category === name).length;

  const filters = (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="mb-3 border-b border-border pb-3 text-lg font-bold">
          Categories
        </h2>
        <ul className="flex flex-col">
          {['All', ...store.categoryNames].map((name) => (
            <li key={name}>
              <button
                type="button"
                aria-pressed={category === name}
                onClick={() => pickCategory(name)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-start hover:bg-primary-soft ${category === name ? 'bg-primary-soft font-semibold text-primary' : ''}`}
              >
                <span>{name === 'All' ? 'All products' : name}</span>
                <span className="text-sm text-muted">{count(name)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-3 border-b border-border pb-3 text-lg font-bold">
          Price {currency ? `(${currency})` : ''}
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            From
            <input
              inputMode="decimal"
              value={min}
              onChange={(e) => {
                setMin(e.target.value);
                setPage(1);
              }}
              placeholder="0"
              aria-invalid={Boolean(min) && low === undefined}
              className="min-h-11 rounded-lg border border-border px-3"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            To
            <input
              inputMode="decimal"
              value={max}
              onChange={(e) => {
                setMax(e.target.value);
                setPage(1);
              }}
              placeholder="Any"
              aria-invalid={Boolean(max) && high === undefined}
              className="min-h-11 rounded-lg border border-border px-3"
            />
          </label>
        </div>
      </section>
      <section>
        <h2 className="mb-3 border-b border-border pb-3 text-lg font-bold">
          Availability
        </h2>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={inStock}
            onChange={(e) => {
              setInStock(e.target.checked);
              setPage(1);
            }}
            className="size-5 accent-primary"
          />
          In stock only
        </label>
      </section>
      {filtered ? (
        <button
          type="button"
          onClick={clear}
          className="self-start rounded-lg border border-border px-4 py-2 font-medium hover:border-primary hover:text-primary"
        >
          Clear all filters
        </button>
      ) : null}
    </div>
  );

  const toggle = (
    value: typeof layout,
    label: string,
    icon: React.ReactNode,
  ) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={layout === value}
      onClick={() => setLayout(value)}
      className={`flex size-10 items-center justify-center rounded-lg border ${layout === value ? 'border-primary bg-primary text-accent' : 'border-border hover:border-primary'}`}
    >
      {icon}
    </button>
  );

  return (
    <Page
      crumbs={
        pathCategory
          ? [{ label: 'Shop', href: '/shop' }, { label: pathCategory }]
          : [{ label: 'Shop' }]
      }
      title={pathCategory ?? 'Shop'}
    >
      {!store.ready ? (
        <NeedsDestination text="Prices and stock differ by country, so pick where the order is going." />
      ) : !store.productsLoaded ? (
        <ProductsLoading error={store.productsError} />
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[280px_1fr]">
          <aside
            aria-label="Filters"
            className="rounded-2xl border border-border p-5 max-lg:hidden"
          >
            {filters}
          </aside>

          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-3">
              <p aria-live="polite" className="ps-2">
                Showing{' '}
                <strong>
                  {found.length === 0 ? 0 : (current - 1) * PAGE_SIZE + 1}–
                  {(current - 1) * PAGE_SIZE + shown.length}
                </strong>{' '}
                of <strong>{found.length}</strong> products
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFiltersOpen(!filtersOpen)}
                  aria-expanded={filtersOpen}
                  className="min-h-10 rounded-lg border border-border px-4 font-medium lg:hidden"
                >
                  Filters
                </button>
                <label className="flex items-center gap-2 text-sm">
                  <span className="sr-only sm:not-sr-only">Sort by</span>
                  <select
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value as Sort);
                      setPage(1);
                    }}
                    className="min-h-10 rounded-lg border border-border bg-surface px-3"
                  >
                    {Object.entries(SORTS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="hidden items-center gap-2 sm:flex">
                  {toggle('grid-3', 'Three columns', Icon.grid())}
                  {toggle('grid-4', 'Four columns', Icon.grid())}
                  {toggle('list', 'List', Icon.list())}
                </div>
              </div>
            </div>

            {filtersOpen ? (
              <div className="rounded-2xl border border-border p-5 lg:hidden">
                {filters}
              </div>
            ) : null}

            {shown.length === 0 ? (
              <EmptyState title="No products found">
                Try a different search, or{' '}
                <button
                  type="button"
                  onClick={clear}
                  className="text-primary underline"
                >
                  clear the filters
                </button>
                .
              </EmptyState>
            ) : (
              <ul
                className={
                  layout === 'list'
                    ? 'flex flex-col gap-4'
                    : layout === 'grid-3'
                      ? 'grid grid-cols-2 gap-4 lg:grid-cols-3'
                      : 'grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4'
                }
              >
                {shown.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    list={layout === 'list'}
                  />
                ))}
              </ul>
            )}

            {pages > 1 ? (
              <nav
                aria-label="Pages"
                className="flex flex-wrap items-center justify-center gap-2"
              >
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={current === 1}
                  onClick={() => setPage(current - 1)}
                  className="flex size-10 items-center justify-center rounded-lg border border-border disabled:opacity-40"
                >
                  {Icon.chevronLeft()}
                </button>
                {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-current={n === current ? 'page' : undefined}
                    onClick={() => setPage(n)}
                    className={`size-10 rounded-lg border font-medium ${n === current ? 'border-primary bg-primary text-accent' : 'border-border hover:border-primary'}`}
                  >
                    {n}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={current === pages}
                  onClick={() => setPage(current + 1)}
                  className="flex size-10 items-center justify-center rounded-lg border border-border disabled:opacity-40"
                >
                  {Icon.chevronRight()}
                </button>
              </nav>
            ) : null}
          </div>
        </div>
      )}
    </Page>
  );
}
