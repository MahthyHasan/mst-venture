import type { OrderStatus } from '@mst/contracts';
import { cx } from './cx.js';
import { Icon } from './icons.js';

const STEPS = [
  { label: 'Confirmed', icon: Icon.check },
  { label: 'Preparing', icon: Icon.box },
  { label: 'On the way', icon: Icon.truck },
  { label: 'Delivered', icon: Icon.home },
] as const;

const stepOf: Record<OrderStatus, number> = {
  pending_payment: -2,
  confirmed: 0,
  picking: 1,
  packed: 1,
  ready_for_dispatch: 1,
  out_for_delivery: 2,
  delivery_failed: 2,
  returned: 2,
  delivered: 3,
  cancelled: -1,
};

/** Where an order is, from the buyer's point of view. */
export function OrderProgress({ status }: { status: OrderStatus }) {
  const current = stepOf[status];

  if (current === -2) {
    return (
      <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm font-medium text-warning">
        Waiting for payment. The order is held for you until it is paid.
      </p>
    );
  }

  if (current < 0) {
    return (
      <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm font-medium text-muted">
        This order was cancelled.
      </p>
    );
  }
  return (
    <div>
      <ol className="flex items-start">
        {STEPS.map((step, index) => {
          const reached = index <= current;
          const failed =
            (status === 'delivery_failed' || status === 'returned') &&
            index === current;
          return (
            <li
              key={step.label}
              aria-current={index === current ? 'step' : undefined}
              className="relative flex flex-1 flex-col items-center gap-1 text-center"
            >
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className={cx(
                    'absolute top-4 end-1/2 h-0.5 w-full',
                    reached ? 'bg-primary' : 'bg-border',
                  )}
                />
              ) : null}
              <span
                className={cx(
                  'relative z-10 flex size-8 items-center justify-center rounded-full border-2',
                  failed
                    ? 'border-danger bg-danger-soft text-danger'
                    : reached
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-border bg-surface text-muted',
                )}
              >
                {step.icon({ width: 16, height: 16 })}
              </span>
              <span
                className={cx(
                  'text-xs font-medium',
                  reached ? 'text-text' : 'text-muted',
                )}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
      {status === 'returned' ? (
        <p className="mt-2 text-sm text-danger">
          We could not deliver this order and it is back with us. If you paid,
          the money will be returned.
        </p>
      ) : null}
      {status === 'delivery_failed' ? (
        <p className="mt-2 text-sm text-danger">
          The delivery did not succeed. We are arranging another attempt.
        </p>
      ) : null}
    </div>
  );
}
