'use client';

import { useEffect } from 'react';

/** Registers the service worker, in production and on localhost only. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const local =
      location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (process.env.NODE_ENV !== 'production' && !local) return;
    void navigator.serviceWorker.register('/sw.js', { scope: '/' });
  }, []);
  return null;
}
