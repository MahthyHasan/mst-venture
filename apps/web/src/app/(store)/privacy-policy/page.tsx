import type { Metadata } from 'next';
import { PRIVACY } from '../../content';
import { Legal } from '../../info-pages';

export const metadata: Metadata = { title: 'Privacy policy | MST Venture' };

export default function Page() {
  return (
    <Legal title="Privacy policy" crumb="Privacy policy" sections={PRIVACY} />
  );
}
