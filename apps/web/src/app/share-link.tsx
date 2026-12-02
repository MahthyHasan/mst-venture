'use client';

import type { BuyerOrder } from '@mst/contracts';
import { Alert, Button, formatTime, useAction } from '@mst/ui';
import { useState } from 'react';
import { useStore } from './store';

/**
 * A link for whoever receives the parcel, to see where it is. It shows the
 * delivery and nothing about the buyer's account or payment, and stops
 * working after a day.
 */
export function ShareLink({ order }: { order: BuyerOrder }) {
  const { client } = useStore();
  const action = useAction();
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const [copied, setCopied] = useState(false);

  const create = () =>
    void action.run(async () => {
      setLink(await client.call((api) => api.trackingLink(order.id)));
    });

  const share = async () => {
    if (!link) return;
    if (typeof navigator.share === 'function') {
      await navigator
        .share({ title: `Order ${order.orderNumber}`, url: link.url })
        .catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(link.url).catch(() => undefined);
    setCopied(true);
  };

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Follow this delivery</h3>
          <p className="text-sm text-muted">
            Share a link so the person receiving it can see where it is. It
            shows nothing about your account or payment.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={link ? () => void share() : create}
          disabled={action.busy}
        >
          {link ? (copied ? 'Copied' : 'Share the link') : 'Get a link'}
        </Button>
      </div>
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {link ? (
        <p className="text-sm">
          <a
            className="break-all text-primary underline"
            href={link.url}
            target="_blank"
            rel="noreferrer"
          >
            {link.url}
          </a>
          <span className="block text-muted">
            Works until {formatTime(link.expiresAt, order.timeZone)}.
          </span>
        </p>
      ) : null}
    </section>
  );
}
