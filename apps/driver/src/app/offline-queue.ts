/**
 * What the driver did on the phone, kept in the phone until the server has it.
 * Nothing here holds a token. Each action has its own ID, so sending it twice
 * (a flaky connection, a retry) does it once on the server.
 */

export type ActionType =
  'accept' | 'pickup' | 'start' | 'complete' | 'fail' | 'location';

export interface QueuedAction {
  /** Order of arrival; set by the store. */
  seq?: number;
  /** Whose phone session made it: another driver's queue is never sent. */
  userId: string;
  clientId: string;
  type: ActionType;
  orderId: string;
  /** The rest of the request: code, cash, photoId, points, reason … */
  payload: Record<string, unknown>;
  createdAt: number;
  /** Set when the server refused it. It stays until the driver dismisses it. */
  problem?: string;
}

export interface QueuedPhoto {
  photoId: string;
  userId: string;
  orderId: string;
  blob: Blob;
  createdAt: number;
}

const DB = 'mst-driver';
const ACTIONS = 'actions';
const PHOTOS = 'photos';

/** An ID the server accepts: letters, digits, `_` and `-`, 8 to 64 long. */
export function newId(prefix: string): string {
  const random = crypto.randomUUID().replaceAll('-', '');
  return `${prefix}-${random}`.slice(0, 64);
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(ACTIONS, { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore(PHOTOS, { keyPath: 'photoId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  store: string,
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export const queue = {
  async list(userId: string): Promise<QueuedAction[]> {
    const all = await run<QueuedAction[]>(ACTIONS, 'readonly', (s) =>
      s.getAll(),
    );
    return all
      .filter((a) => a.userId === userId)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  },
  async add(action: Omit<QueuedAction, 'seq'>): Promise<void> {
    await run(ACTIONS, 'readwrite', (s) => s.add(action));
  },
  async remove(seq: number): Promise<void> {
    await run(ACTIONS, 'readwrite', (s) => s.delete(seq));
  },
  async markProblem(action: QueuedAction, problem: string): Promise<void> {
    await run(ACTIONS, 'readwrite', (s) => s.put({ ...action, problem }));
  },
  async addPhoto(photo: QueuedPhoto): Promise<void> {
    await run(PHOTOS, 'readwrite', (s) => s.put(photo));
  },
  async photo(photoId: string): Promise<QueuedPhoto | undefined> {
    return run<QueuedPhoto | undefined>(PHOTOS, 'readonly', (s) =>
      s.get(photoId),
    );
  },
  async removePhoto(photoId: string): Promise<void> {
    await run(PHOTOS, 'readwrite', (s) => s.delete(photoId));
  },
};
