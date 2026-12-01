import { OrderDetail } from '../../../../orders';

// Opted out of instant-navigation checks: this page has no content to prefetch.
export const instant = false;

export default function OrderPage() {
  return <OrderDetail />;
}
