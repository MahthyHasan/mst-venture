import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ShopView } from '../../shop-view';

export const metadata: Metadata = { title: 'Shop | MST Venture' };

export default function ShopPage() {
  // The filters read the address bar, which needs a loading fallback.
  return (
    <Suspense>
      <ShopView />
    </Suspense>
  );
}
