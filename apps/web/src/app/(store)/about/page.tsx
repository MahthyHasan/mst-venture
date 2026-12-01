import type { Metadata } from 'next';
import { About } from '../../info-pages';

export const metadata: Metadata = { title: 'About us | MST Venture' };

export default function Page() {
  return <About />;
}
