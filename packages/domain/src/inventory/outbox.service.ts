import type { Models } from '@mst/db';
import type { ClientSession } from 'mongoose';

type OutboxModels = Pick<Models, 'OutboxEvent'>;

/** Maximum tries before an event is set aside for a person to look at. */
export const MAX_ATTEMPTS = 6;
/** A worker that does not finish in this time loses the event to another. */
export const LEASE_MS = 60_000;

/**
 * Writes an event in the caller's transaction, so the event exists if and only
 * if the change does. Plain values only in the payload.
 */
export async function addEvent(
  models: OutboxModels,
  session: ClientSession,
  event: {
    organizationId: string;
    countryCode?: string;
    type: string;
    payload: Record<string, unknown>;
    now?: Date;
  },
): Promise<void> {
  await models.OutboxEvent.create(
    [
      {
        organizationId: event.organizationId,
        ...(event.countryCode && { countryCode: event.countryCode }),
        type: event.type,
        payload: event.payload,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: event.now ?? new Date(),
      },
    ],
    { session },
  );
}

export interface OutboxEventRecord {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export type OutboxHandler = (event: OutboxEventRecord) => Promise<void>;

/** Seconds to wait after a failed try: 30, 60, 120 and so on, up to an hour. */
export const backoffSeconds = (attempts: number) =>
  Math.min(30 * 2 ** Math.max(attempts - 1, 0), 3600);

/**
 * Hands out the events written by changes, one at a time, to the code that
 * reacts to them. The events live in the database, never only in a queue, so a
 * restart of a worker or of Redis loses nothing: an event that was being
 * worked on when a worker died is picked up again when its lease runs out.
 */
export class OutboxDispatcher {
  private readonly handlers = new Map<string, OutboxHandler>();

  constructor(
    private readonly models: OutboxModels,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** What to do for an event type. */
  on(type: string, handler: OutboxHandler): this {
    this.handlers.set(type, handler);
    return this;
  }

  /** Works through due events. Returns how many were handled successfully. */
  async run(limit = 50): Promise<number> {
    let done = 0;
    for (let i = 0; i < limit; i++) {
      const event = await this.claim();
      if (!event) break;
      if (await this.handle(event)) done += 1;
    }
    return done;
  }

  /** Takes the next due event: waiting, or whose worker never finished. */
  private claim() {
    const now = this.now();
    return this.models.OutboxEvent.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: now } },
          { status: 'processing', lockedUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          status: 'processing',
          lockedUntil: new Date(now.getTime() + LEASE_MS),
        },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
    ).lean();
  }

  private async handle(event: {
    _id: { toString(): string };
    type: string;
    payload: unknown;
    attempts: number;
  }): Promise<boolean> {
    const handler = this.handlers.get(event.type);
    try {
      // An event no one listens for yet is simply marked done.
      await handler?.({
        id: event._id.toString(),
        type: event.type,
        payload: event.payload as Record<string, unknown>,
        attempts: event.attempts,
      });
      await this.models.OutboxEvent.updateOne(
        { _id: event._id },
        {
          $set: { status: 'done', processedAt: this.now() },
          $unset: { lockedUntil: '' },
        },
      );
      return true;
    } catch (error) {
      const failed = event.attempts >= MAX_ATTEMPTS;
      await this.models.OutboxEvent.updateOne(
        { _id: event._id },
        {
          $set: {
            status: failed ? 'failed' : 'pending',
            nextAttemptAt: new Date(
              this.now().getTime() + backoffSeconds(event.attempts) * 1000,
            ),
            // The message only: never the payload, which may hold personal data.
            lastError: (error instanceof Error
              ? error.message
              : 'Failed'
            ).slice(0, 300),
          },
          $unset: { lockedUntil: '' },
        },
      );
      return false;
    }
  }
}
