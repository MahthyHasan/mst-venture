import type { Metadata } from 'next';
import { CheckoutView } from '../../checkout';

export const metadata: Metadata = { title: 'Checkout | MST Venture' };

export default function CheckoutPage() {
  return <CheckoutView />;
}
