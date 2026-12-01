import type { Metadata } from 'next';
import { MockPay } from '../../../../mock-pay';

export const metadata: Metadata = {
  title: 'Test payment | MST Venture',
  robots: { index: false },
};

export default function Page() {
  return <MockPay />;
}
