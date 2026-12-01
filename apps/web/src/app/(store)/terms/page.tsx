import type { Metadata } from 'next';
import { TERMS } from '../../content';
import { Legal } from '../../info-pages';

export const metadata: Metadata = { title: 'Terms of use | MST Venture' };

export default function Page() {
  return <Legal title="Terms of use" crumb="Terms of use" sections={TERMS} />;
}
