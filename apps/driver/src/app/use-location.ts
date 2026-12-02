'use client';

import { useEffect, useRef, useState } from 'react';
import type { Outbox } from './use-outbox';

const MIN_GAP_MS = 15_000;

/** The last place the phone reported, kept in memory only. */
export const lastPosition: { lat?: number; lng?: number } = {};

/**
 * Shares where the driver is, only while a delivery is on the road and only
 * after the driver agreed. Each point is saved with the other offline actions,
 * so a tunnel does not lose it. It stops as soon as no delivery is on the road.
 */
export function useLocationSharing(
  onRoad: string[],
  consent: boolean,
  enqueue: Outbox['enqueue'],
) {
  const [error, setError] = useState<string>();
  const send = useRef(enqueue);
  useEffect(() => {
    send.current = enqueue;
  });
  const key = onRoad.join(',');
  const sharing = consent && key !== '' && 'geolocation' in navigator;

  useEffect(() => {
    if (!sharing) return;
    const orders = key.split(',');
    let last = 0;
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        lastPosition.lat = position.coords.latitude;
        lastPosition.lng = position.coords.longitude;
        setError(undefined);
        const now = Date.now();
        if (now - last < MIN_GAP_MS) return;
        last = now;
        const point = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyMeters: Math.round(position.coords.accuracy),
          recordedAt: new Date(position.timestamp).toISOString(),
        };
        for (const orderId of orders) {
          void send.current('location', orderId, { points: [point] });
        }
      },
      (failure) =>
        setError(
          failure.code === failure.PERMISSION_DENIED
            ? 'Location is blocked in this browser. Allow it in the settings.'
            : 'The phone cannot tell where you are right now.',
        ),
      { enableHighAccuracy: false, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [sharing, key]);

  return { sharing, error: sharing ? error : undefined };
}
