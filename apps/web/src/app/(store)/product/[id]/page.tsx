import type { Metadata } from 'next';
import { ProductView } from '../../../product-view';

export const metadata: Metadata = { title: 'Product | MST Venture' };

export default function ProductPage() {
  return <ProductView />;
}
