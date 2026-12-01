import type { Metadata } from 'next';
import { Wishlist } from '../../lists';

export const metadata: Metadata = { title: 'Wishlist | MST Venture' };

export default function WishlistPage() {
  return <Wishlist />;
}
