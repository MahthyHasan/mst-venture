'use client';

import { useParams } from 'next/navigation';
import { ShopView } from './shop-view';

/** A category of the shop, with its own address (/category/Dairy). */
export function CategoryPage() {
  const { name } = useParams<{ name: string }>();
  return <ShopView pathCategory={decodeURIComponent(name)} />;
}
