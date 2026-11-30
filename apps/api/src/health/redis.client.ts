import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';

/** A Redis connection used only to report health. */
export class RedisHealthClient implements OnApplicationShutdown {
  private readonly client: Redis;

  constructor(url: string) {
    const logger = new Logger(RedisHealthClient.name);
    this.client = new Redis(url, {
      // Fail a ping at once while disconnected instead of queueing it.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });

    // Log each outage once, not on every reconnect attempt.
    let reported = false;
    this.client.on('error', (error: Error) => {
      if (!reported) logger.warn(`Redis connection error: ${error.message}`);
      reported = true;
    });
    this.client.on('ready', () => {
      reported = false;
    });
  }

  ping(): Promise<string> {
    return this.client.ping();
  }

  onApplicationShutdown(): void {
    this.client.disconnect();
  }
}
