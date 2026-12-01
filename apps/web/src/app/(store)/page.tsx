'use client';

import { Icon } from '@mst/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CategoryTiles,
  CountryBanners,
  DeliveryBanner,
  FeatureStrip,
  Hero,
  HowItWorks,
  SectionTitle,
} from '../home';
import { NeedsDestination, ProductCard, ProductsLoading } from '../parts';
import { useStore } from '../store';

export default function HomePage() {
  const router = useRouter();
  const {
    ready,
    areaName,
    categoryNames,
    products,
    productsLoaded,
    productsError,
    openPanel,
  } = useStore();
  const toShop = () => router.push('/shop');

  return (
    <div className="mx-auto flex w-full max-w-360 flex-1 flex-col gap-16 px-4 py-6 lg:gap-24 lg:px-8">
      <div className="flex flex-col gap-6">
        <Hero onShop={toShop} />
        <FeatureStrip />
      </div>

      <CategoryTiles
        names={categoryNames}
        onPick={(name) =>
          router.push(`/shop?category=${encodeURIComponent(name)}`)
        }
      />

      <section aria-label="Popular products" className="flex flex-col gap-6">
        <SectionTitle
          title="Popular Right Now"
          subtitle={
            areaName
              ? `Fresh stock for ${areaName}, with local prices.`
              : 'Choose a destination to see local stock and prices.'
          }
        />
        {!ready ? (
          <NeedsDestination text="Prices and stock differ by country, so pick where the order is going." />
        ) : !productsLoaded ? (
          <ProductsLoading error={productsError} />
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {products.slice(0, 10).map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </ul>
            <div className="flex justify-center">
              <Link
                href="/shop"
                className="inline-flex items-center gap-2 rounded-lg border border-primary px-6 py-3 font-semibold text-primary hover:bg-primary-soft"
              >
                View all products {Icon.arrowUpRight({ width: 18, height: 18 })}
              </Link>
            </div>
          </>
        )}
      </section>

      <DeliveryBanner onShop={toShop} />
      <CountryBanners
        onPick={(country) => openPanel('destination', { country })}
      />
      <HowItWorks />
    </div>
  );
}
