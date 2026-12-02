import { loadRootEnv, webSecurityHeaders } from '@mst/config';
import type { NextConfig } from 'next';

// Reads the shared .env file in the repository root.
loadRootEnv();

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // The worker must always be checked for a new version.
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          { key: 'Service-Worker-Allowed', value: '/' },
          { key: 'Content-Type', value: 'text/javascript; charset=utf-8' },
        ],
      },
      {
        source: '/:path*',
        headers: webSecurityHeaders({
          production: process.env.NODE_ENV === 'production',
          geolocation: true,
        }),
      },
    ];
  },
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
