import { notFound } from 'next/navigation';

// Any address that is not a page of the shop shows the shop's own 404 page.
// Opted out of instant-navigation checks: this page has no content to prefetch.
export const instant = false;

export default function Page() {
  notFound();
}
