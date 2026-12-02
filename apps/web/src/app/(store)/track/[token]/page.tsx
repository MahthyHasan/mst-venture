import type { Metadata } from 'next';
import { TrackView } from '../../../track-view';

export const metadata: Metadata = {
  title: 'Follow your delivery | MST Venture',
  // A link for one delivery, shared by its buyer: not for search engines.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function Page() {
  return <TrackView />;
}
