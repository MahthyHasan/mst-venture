import { createHash } from 'node:crypto';
import type { Models } from '@mst/db';
import { DomainError } from '../errors.js';

type IdempotencyModels = Pick<Models, 'IdempotencyKey'>;

/** Works out the same text for the same data, whatever the key order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** A request left "in progress" this long is assumed to have crashed. */
const STALE_MS = 2 * 60_000;
const WAIT_MS = 15_000;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

/**
 * Makes a request safe to send twice. The first request with a key does the
 * work and keeps its answer; any repeat returns that answer without working
 * again. A key cannot be reused for a different request.
 */
export class IdempotencyService {
  constructor(
    private readonly models: IdempotencyModels,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run<T>(
    userId: string,
    action: string,
    key: string,
    request: unknown,
    work: () => Promise<T>,
  ): Promise<T> {
    const fingerprint = createHash('sha256')
      .update(stable(request))
      .digest('hex');
    const identity = { userId, action, key };
    const end = this.now().getTime() + WAIT_MS;

    for (;;) {
      if (await this.claim(identity, fingerprint)) {
        try {
          const result = await work();
          await this.models.IdempotencyKey.updateOne(identity, {
            $set: {
              status: 'done',
              result: JSON.parse(JSON.stringify(result)),
            },
          });
          return result;
        } catch (error) {
          // A failed request leaves no trace, so it can be sent again.
          await this.models.IdempotencyKey.deleteOne({
            ...identity,
            status: 'in_progress',
          });
          throw error;
        }
      }

      const found = await this.models.IdempotencyKey.findOne(identity).lean();
      // The first request failed and left nothing: claim it now.
      if (!found) continue;
      if (found.fingerprint !== fingerprint) {
        throw new DomainError(
          'CONFLICT',
          'This request key was already used for a different request.',
        );
      }
      if (found.status === 'done') return found.result as T;

      const age = this.now().getTime() - (found.createdAt as Date).getTime();
      if (age > STALE_MS) {
        // The first request crashed. Clear its claim, then claim it.
        await this.models.IdempotencyKey.deleteOne({
          ...identity,
          status: 'in_progress',
          createdAt: found.createdAt,
        });
        continue;
      }
      if (this.now().getTime() > end) {
        throw new DomainError(
          'CONFLICT',
          'This request is still being processed. Try again in a moment.',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  /** True if this request is the first and may do the work. */
  private async claim(
    identity: { userId: string; action: string; key: string },
    fingerprint: string,
  ): Promise<boolean> {
    try {
      await this.models.IdempotencyKey.create({
        ...identity,
        fingerprint,
        status: 'in_progress',
      });
      return true;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      return false;
    }
  }
}
