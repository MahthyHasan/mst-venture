import { loadRootEnv } from '@mst/config';
import type { NextConfig } from 'next';

// Reads the shared .env file in the repository root.
loadRootEnv();

const nextConfig: NextConfig = {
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
