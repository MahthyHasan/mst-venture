import type { MetadataRoute } from 'next';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

/** Search engines may read the shop, but not the pages that belong to one person. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/account',
        '/checkout',
        '/cart',
        '/order-success',
        '/track',
        '/verify',
        '/reset-password',
      ],
    },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
