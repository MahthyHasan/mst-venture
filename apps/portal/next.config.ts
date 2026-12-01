import { loadRootEnv, webSecurityHeaders } from '@mst/config';
import type { NextConfig } from 'next';

// Reads the shared .env file in the repository root.
loadRootEnv();

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: '/:path*',
        headers: webSecurityHeaders({
          production: process.env.NODE_ENV === 'production',
          geolocation: false,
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
