import type { Metadata } from 'next';
import { OrderSuccess } from '../../../orders';

export const metadata: Metadata = {
  title: 'Order placed | MST Venture',
  robots: { index: false },
};

export default function OrderSuccessPage() {
  return <OrderSuccess />;
}
