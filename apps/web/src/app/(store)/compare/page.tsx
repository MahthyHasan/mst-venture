import type { Metadata } from 'next';
import { Compare } from '../../lists';

export const metadata: Metadata = { title: 'Compare | MST Venture' };

export default function ComparePage() {
  return <Compare />;
}
