'use client';

import type { CountryCode } from '@mst/contracts';
import { Button, CategoryGlyph, Icon } from '@mst/ui';
import { BagArt, grain, PouchArt, RoundBadge } from './art';
import { COUNTRY_NAMES } from './shop-types';

function ShopNow({
  onClick,
  variant = 'accent',
  label = 'Shop Now',
}: {
  onClick: () => void;
  variant?: 'accent' | 'primary';
  label?: string;
}) {
  return (
    <Button variant={variant} size="lg" onClick={onClick}>
      {label} {Icon.arrowUpRight({ width: 18, height: 18 })}
    </Button>
  );
}

export function Hero({ onShop }: { onShop: () => void }) {
  return (
    <section
      aria-label="Welcome"
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
    >
      <div className="relative flex min-h-[420px] flex-col justify-end overflow-hidden rounded-3xl bg-linear-to-b from-[#0b6b5c] via-primary to-[#021f24] p-8 text-white lg:min-h-[640px]">
        <PouchArt className="absolute inset-x-0 top-0 mx-auto h-[68%] w-auto max-w-full" />
        <div className="relative">
          <h2 className="text-3xl font-bold tracking-tight">
            Your Family&rsquo;s Daily Store.
          </h2>
          <p className="mt-3 mb-5">Fresh stock, local prices, local team.</p>
          <ShopNow onClick={onShop} />
        </div>
      </div>

      <div className="relative flex min-h-[420px] items-center overflow-hidden rounded-3xl bg-[#ee5a1f] p-8 text-white sm:p-12 lg:min-h-[640px]">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-25 mix-blend-multiply"
          style={{ backgroundImage: grain }}
        />
        <BagArt className="absolute -bottom-6 -end-10 h-[88%] w-auto opacity-95 max-sm:h-[55%] max-sm:opacity-50" />
        <div className="relative max-w-xl">
          <h1 className="text-4xl leading-[1.15] font-bold tracking-tight sm:text-5xl lg:text-6xl">
            Send Groceries Home, From Anywhere
          </h1>
          <p className="mt-5 mb-8 max-w-md text-lg">
            Choose where the delivery goes. We show that country&rsquo;s
            products and prices, and a local driver brings it to the door.
          </p>
          <ShopNow onClick={onShop} />
        </div>
      </div>
    </section>
  );
}

const strip = [
  [Icon.truck, 'Local delivery', 'A local driver brings it to the door.'],
  [Icon.wallet, 'Pay on delivery', 'The recipient pays in cash on arrival.'],
  [Icon.clock, 'Track every step', 'From confirmed to delivered.'],
  [Icon.tag, 'Country pricing', 'Local prices in LKR and QAR.'],
] as const;

export function FeatureStrip() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {strip.map(([icon, title, text]) => (
        <li
          key={title}
          className="flex items-center gap-3 rounded-xl bg-[#fafafa] px-3 py-3"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-accent">
            {icon({ width: 22, height: 22 })}
          </span>
          <span>
            <span className="block text-sm font-semibold">{title}</span>
            <span className="block text-xs text-muted">{text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SectionTitle({
  title,
  subtitle,
  centered = false,
}: {
  title: string;
  subtitle?: string;
  centered?: boolean;
}) {
  return (
    <div className={centered ? 'text-center' : 'text-start'}>
      <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h2>
      {subtitle ? <p className="mt-2 text-muted">{subtitle}</p> : null}
    </div>
  );
}

const tileColors: Record<string, string> = {
  Staples: 'bg-[#ffeb69]',
  Dairy: 'bg-[#a0e2e0]',
  Fresh: 'bg-[#9ee872]',
  Drinks: 'bg-[#ffd6ef]',
  Household: 'bg-[#c0f2dc]',
};

export function CategoryTiles({
  names,
  onPick,
}: {
  names: string[];
  onPick: (category: string) => void;
}) {
  return (
    <section aria-labelledby="categories" className="flex flex-col gap-8">
      <div id="categories">
        <SectionTitle
          centered
          title="Popular Categories"
          subtitle="Discover our most popular picks loved by customers."
        />
      </div>
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {names.map((name) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => onPick(name)}
              className="group flex w-full flex-col items-center gap-3 text-center"
            >
              <span
                className={`flex aspect-[5/4] w-full items-center justify-center rounded-2xl ${tileColors[name] ?? 'bg-[#e4eef0]'} transition group-hover:-translate-y-1`}
              >
                <CategoryGlyph
                  category={name}
                  className="size-24 text-primary"
                />
              </span>
              <span className="font-medium">{name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DeliveryBanner({ onShop }: { onShop: () => void }) {
  return (
    <section className="grid items-center gap-6 overflow-hidden rounded-2xl border border-border bg-surface p-6 md:grid-cols-[1fr_1.4fr_1fr] md:p-0">
      <div className="hidden h-full items-end justify-center bg-primary-soft md:flex">
        <div className="relative flex h-56 w-full items-center justify-center">
          <span className="absolute size-44 rounded-full bg-accent/60" />
          {Icon.truck({
            width: 120,
            height: 120,
            className: 'relative text-primary',
          })}
        </div>
      </div>
      <div className="md:py-8">
        <h2 className="text-2xl leading-snug font-bold text-primary sm:text-3xl">
          Groceries delivered to your family&rsquo;s door step
        </h2>
        <p className="mt-3 mb-5 max-w-md text-muted">
          Fresh groceries and daily essentials delivered straight to the
          doorstep by a local team, with care.
        </p>
        <ShopNow variant="primary" onClick={onShop} />
      </div>
      <div className="hidden justify-center p-6 md:flex">
        <RoundBadge className="size-52" />
      </div>
    </section>
  );
}

const countryBanners: {
  code: CountryCode;
  title: string;
  text: string;
  tone: string;
  glyph: string;
}[] = [
  {
    code: 'LK',
    title: 'Send to Sri Lanka',
    text: 'Rice, tea, spices and daily needs, delivered in LKR.',
    tone: 'from-[#0b6b5c] to-[#04353c]',
    glyph: 'Fresh',
  },
  {
    code: 'QA',
    title: 'Send to Qatar',
    text: 'Dates, laban and household basics, delivered in QAR.',
    tone: 'from-[#c2410c] to-[#7c2d12]',
    glyph: 'Staples',
  },
];

export function CountryBanners({
  onPick,
}: {
  onPick: (country: CountryCode) => void;
}) {
  return (
    <section
      aria-label="Choose a country"
      className="grid gap-6 md:grid-cols-2"
    >
      {countryBanners.map((banner) => (
        <div
          key={banner.code}
          className={`relative flex min-h-[320px] flex-col justify-end overflow-hidden rounded-3xl bg-linear-to-br ${banner.tone} p-8 text-white`}
        >
          <CategoryGlyph
            category={banner.glyph}
            className="absolute -top-6 -end-6 size-72 text-white/15"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-linear-to-t from-black/50 to-transparent"
          />
          <div className="relative">
            <h2 className="text-3xl font-bold tracking-tight">
              {banner.title}
            </h2>
            <p className="mt-2 mb-5 max-w-sm">{banner.text}</p>
            <ShopNow
              onClick={() => onPick(banner.code)}
              label={`Shop ${COUNTRY_NAMES[banner.code]}`}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

const steps = [
  [
    Icon.pin,
    'bg-[#c0f2dc]',
    'Choose the destination',
    'Pick the country and area where the delivery goes. That decides the products, prices and currency.',
  ],
  [
    Icon.cart,
    'bg-[#ffeb69]',
    'Shop and place the order',
    'Add products, enter who receives them and choose cash on delivery.',
  ],
  [
    Icon.truck,
    'bg-[#a0e2e0]',
    'A local team delivers',
    'The warehouse packs it and a local driver brings it, with a delivery code for the recipient.',
  ],
  [
    Icon.clock,
    'bg-[#ffd6ef]',
    'Follow every step',
    'See the order confirmed, prepared, on the way and delivered, from wherever you are.',
  ],
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="flex flex-col gap-8 scroll-mt-40">
      <SectionTitle
        title="How it works"
        subtitle="Order from anywhere. A local team does the rest."
      />
      <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map(([icon, color, title, text], index) => (
          <li
            key={title}
            className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4"
          >
            <span
              className={`flex aspect-[4/3] items-center justify-center rounded-xl ${color} text-primary`}
            >
              {icon({ width: 72, height: 72, strokeWidth: 1.4 })}
            </span>
            <span className="w-fit rounded-md bg-[#e3f6df] px-2 py-0.5 text-xs font-medium text-success">
              Step {index + 1}
            </span>
            <h3 className="text-lg leading-snug font-semibold">{title}</h3>
            <p className="text-sm text-muted">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const trust = [
  [Icon.lock, 'Delivery code', 'on every order'],
  [Icon.box, 'Stock reserved', 'the moment you order'],
  [Icon.tag, 'Prices set', 'by the local team'],
  [Icon.clock, 'Cancel any time', 'until picking starts'],
] as const;

export function TrustBand() {
  return (
    <div className="bg-primary text-white">
      <ul className="mx-auto grid w-full max-w-360 gap-6 px-4 py-6 sm:grid-cols-2 lg:grid-cols-4 lg:px-8">
        {trust.map(([icon, first, second]) => (
          <li key={first} className="flex items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
              {icon({ width: 22, height: 22 })}
            </span>
            <span className="font-medium">
              {first}
              <br />
              {second}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
