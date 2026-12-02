'use client';

import type { BuyerOrder } from '@mst/contracts';
import { Alert, Button, formatMoney, formatTime, useAction } from '@mst/ui';
import { useStore } from './store';

/**
 * Replacements the warehouse proposes for items it could not find. The buyer
 * agrees or declines; if nothing is said in time, the item is left out and paid
 * back. The server decides what happens: this only shows the offer.
 */
export function SubstitutionPanel({
  order,
  reload,
}: {
  order: BuyerOrder;
  reload: () => void;
}) {
  const { client } = useStore();
  const action = useAction();
  const waiting = order.substitutions.filter((s) => s.status === 'proposed');
  if (waiting.length === 0) return null;

  const answer = (productId: string, accept: boolean) =>
    void action.run(async () => {
      await client.call((api) =>
        accept
          ? api.approveSubstitution(order.id, productId)
          : api.rejectSubstitution(order.id, productId),
      );
      reload();
    });

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-warning bg-warning-soft p-4">
      <h3 className="font-semibold">We need your answer</h3>
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <ul className="flex flex-col gap-4">
        {waiting.map((offer) => (
          <li key={offer.productId} className="flex flex-col gap-2">
            <p className="text-sm">
              We could not find {offer.unitsShort} ×{' '}
              <strong>{offer.originalName}</strong>. Instead we can bring{' '}
              {offer.substitute.quantity} ×{' '}
              <strong>{offer.substitute.name}</strong> ({offer.substitute.unit})
              at {formatMoney(offer.substitute.unitPrice, order.currency)} each.
              You never pay more than the price of the item it replaces.
            </p>
            <p className="text-xs text-muted">
              Answer before {formatTime(offer.expiresAt, order.timeZone)}. If
              you do not, we leave the item out and refund it.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={action.busy}
                onClick={() => answer(offer.productId, true)}
              >
                Yes, bring it
              </Button>
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => answer(offer.productId, false)}
              >
                No thanks
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
