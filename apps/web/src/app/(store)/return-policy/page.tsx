import type { Metadata } from 'next';
import { RETURNS } from '../../content';
import { Legal } from '../../info-pages';

export const metadata: Metadata = {
  title: 'Returns and refunds | MST Venture',
};

export default function Page() {
  return (
    <Legal
      title="Returns and refunds"
      crumb="Returns and refunds"
      sections={RETURNS}
    />
  );
}
