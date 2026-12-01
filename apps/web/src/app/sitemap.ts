import type { MetadataRoute } from 'next';
import { API_URL } from './shop-types';

/** Where the site is served; set in production. */
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

const PAGES = [
  '',
  '/shop',
  '/about',
  '/blog',
  '/faq',
  '/contact',
  '/privacy-policy',
  '/return-policy',
  '/terms',
];

/** The public pages, and a page for every product either market sells. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages: MetadataRoute.Sitemap = PAGES.map((path) => ({
    url: `${SITE}${path}`,
  }));
  const products: MetadataRoute.Sitemap = [];
  for (const country of ['LK', 'QA']) {
    try {
      const response = await fetch(
        `${API_URL}/api/v1/markets/${country}/products`,
        { next: { revalidate: 3600 } },
      );
      if (!response.ok) continue;
      const body = (await response.json()) as { products: { id: string }[] };
      for (const { id } of body.products) {
        products.push({ url: `${SITE}/product/${id}` });
      }
    } catch {
      // The API may be down while the site is built; the pages still list.
    }
  }
  return [...pages, ...products];
}
