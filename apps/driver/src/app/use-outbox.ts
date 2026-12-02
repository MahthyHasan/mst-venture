'use client';

import { ApiRequestError, type Order, type SyncAction } from '@mst/contracts';
import type { SessionClient } from '@mst/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  newId,
  queue,
  type ActionType,
  type QueuedAction,
} from './offline-queue';

const BATCH = 50;
const EVERY_MS = 20_000;

const subscribeOnline = (notify: () => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};

/** Whether the phone thinks it has a connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

const toSync = (a: QueuedAction) =>
  ({
    clientId: a.clientId,
    type: a.type,
    orderId: a.orderId,
    ...a.payload,
  }) as SyncAction;

const isNetwork = (error: unknown) =>
  error instanceof ApiRequestError && error.code === 'NETWORK_ERROR';

/**
 * Sends what the driver did, in order, once. A failed connection leaves
 * everything where it is to try again; a refusal from the server stays on the
 * screen until the driver has seen it.
 */
export function useOutbox(
  client: SessionClient,
  userId: string,
  onSynced: () => void,
) {
  const online = useOnline();
  const [items, setItems] = useState<QueuedAction[]>([]);
  const [flushing, setFlushing] = useState(false);
  const [lastError, setLastError] = useState<string>();
  const busy = useRef(false);
  const synced = useRef(onSynced);
  useEffect(() => {
    synced.current = onSynced;
  });

  const refresh = useCallback(async () => {
    setItems(await queue.list(userId));
  }, [userId]);

  const flush = useCallback(async () => {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    setFlushing(true);
    let changed = false;
    try {
      let batch: QueuedAction[] = [];
      // Returns false when the connection failed: stop and try later.
      const send = async (): Promise<boolean> => {
        const current = batch;
        batch = [];
        if (current.length === 0) return true;
        try {
          const { results } = await client.call((api) =>
            api.driverSync({ actions: current.map(toSync) }),
          );
          for (const action of current) {
            const result = results.find((r) => r.clientId === action.clientId);
            if (!result) continue;
            if (result.outcome === 'rejected' && action.type !== 'location') {
              await queue.markProblem(
                action,
                result.message ?? 'The server refused this.',
              );
            } else {
              // A refused location point only means the delivery has ended.
              await queue.remove(action.seq!);
            }
            changed = true;
          }
          setLastError(undefined);
          return true;
        } catch (error) {
          if (!isNetwork(error)) {
            setLastError(
              error instanceof ApiRequestError
                ? error.message
                : 'Could not send.',
            );
          }
          return false;
        }
      };

      const pending = (await queue.list(userId)).filter((a) => !a.problem);
      for (const action of pending) {
        const photoId = action.payload.photoId;
        if (action.type === 'complete' && typeof photoId === 'string') {
          // Everything before the photo must be there first (the delivery must have started).
          if (!(await send())) return;
          const photo = await queue.photo(photoId);
          if (photo) {
            try {
              await client.call((api) =>
                api.uploadDeliveryPhoto(action.orderId, photoId, photo.blob),
              );
              await queue.removePhoto(photoId);
            } catch (error) {
              if (isNetwork(error)) return;
              await queue.markProblem(
                action,
                `The photo could not be sent: ${
                  error instanceof ApiRequestError ? error.message : 'error'
                }`,
              );
              changed = true;
              continue;
            }
          }
        }
        batch.push(action);
        if (batch.length >= BATCH && !(await send())) return;
      }
      await send();
    } finally {
      busy.current = false;
      setFlushing(false);
      await refresh();
      if (changed) synced.current();
    }
  }, [client, userId, refresh]);

  useEffect(() => {
    // Reads what is saved on the phone (an external store) on start.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh().then(() => flush());
    const timer = setInterval(() => void flush(), EVERY_MS);
    const wake = () => void flush();
    const visible = () => {
      if (document.visibilityState === 'visible') void flush();
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh, flush]);

  const enqueue = useCallback(
    async (
      type: ActionType,
      orderId: string,
      payload: Record<string, unknown> = {},
    ) => {
      await queue.add({
        userId,
        clientId: newId(type),
        type,
        orderId,
        payload,
        createdAt: Date.now(),
      });
      await refresh();
      void flush();
    },
    [userId, refresh, flush],
  );

  /** Keeps a photo on the phone until it can be sent. Returns its ID. */
  const keepPhoto = useCallback(
    async (orderId: string, blob: Blob) => {
      const photoId = newId('photo');
      await queue.addPhoto({
        photoId,
        userId,
        orderId,
        blob,
        createdAt: Date.now(),
      });
      return photoId;
    },
    [userId],
  );

  const dismiss = useCallback(
    async (seq: number) => {
      await queue.remove(seq);
      await refresh();
    },
    [refresh],
  );

  return {
    online,
    flushing,
    lastError,
    pending: items.filter((a) => !a.problem),
    problems: items.filter((a) => a.problem),
    enqueue,
    keepPhoto,
    dismiss,
    flush,
  };
}

export type Outbox = ReturnType<typeof useOutbox>;

/** A job as the driver has left it, even before the server knows. */
export type JobView = Order & { waiting: number; handedIn: boolean };

export function overlay(orders: Order[], pending: QueuedAction[]): JobView[] {
  return orders.map((order) => {
    let view: Order = order;
    let waiting = 0;
    let handedIn = false;
    for (const action of pending.filter((a) => a.orderId === order.id)) {
      if (action.type === 'location') continue;
      waiting += 1;
      const stage = view.delivery?.stage;
      const delivery = { failedAttempts: 0, ...view.delivery };
      if (action.type === 'accept' && (!stage || stage === 'assigned')) {
        view = { ...view, delivery: { ...delivery, stage: 'accepted' } };
      } else if (action.type === 'pickup' && stage === 'accepted') {
        view = { ...view, delivery: { ...delivery, stage: 'picked_up' } };
      } else if (action.type === 'start') {
        view = { ...view, status: 'out_for_delivery' };
      } else if (action.type === 'complete') {
        view = { ...view, status: 'delivered' };
        handedIn = true;
      } else if (action.type === 'fail') {
        view = { ...view, status: 'delivery_failed' };
      }
    }
    return { ...view, waiting, handedIn };
  });
}
