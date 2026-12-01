'use client';

import {
  Alert,
  Button,
  formatMoney,
  Spinner,
  useAction,
  useLoad,
} from '@mst/ui';
import { useParams } from 'next/navigation';
import { Page } from './parts';
import { useStore } from './store';

/**
 * The stand-in for a payment provider's hosted page. It exists only while
 * test payments are on; a real provider's page lives on the provider's site.
 */
export function MockPay() {
  const { ref } = useParams<{ ref: string }>();
  const { client } = useStore();
  const action = useAction();
  const page = useLoad(`mock-${ref}`, () =>
    client.call((api) => api.mockPayment(ref)),
  );
  const payment = page.data;

  const finish = (outcome: 'success' | 'failure') =>
    void action.run(async () => {
      const done = await client.call((api) =>
        api.completeMockPayment(ref, outcome),
      );
      // Back to the shop, which reads the result from the server.
      window.location.href = done.returnUrl ?? '/account/orders';
    });

  return (
    <Page crumbs={[{ label: 'Payment' }]} title="Test payment page">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border p-6">
        <Alert
          tone="warning"
          title="This is a stand-in for a bank's payment page. No money moves."
        />
        {!payment ? (
          page.error ? (
            <Alert tone="error" title={page.error} />
          ) : (
            <Spinner label="Loading the payment" />
          )
        ) : (
          <>
            <p className="text-lg">
              {payment.orderNumber ? (
                <>
                  Order <bdi dir="ltr">{payment.orderNumber}</bdi>:{' '}
                </>
              ) : null}
              <strong>{formatMoney(payment.amount, payment.currency)}</strong>
            </p>
            {payment.status === 'created' ? (
              <div className="flex flex-col gap-3">
                {action.error ? (
                  <Alert tone="error" title={action.error} />
                ) : null}
                <Button
                  disabled={action.busy}
                  onClick={() => finish('success')}
                >
                  Pay successfully
                </Button>
                <Button
                  variant="secondary"
                  disabled={action.busy}
                  onClick={() => finish('failure')}
                >
                  Make the payment fail
                </Button>
              </div>
            ) : (
              <p>
                This payment{' '}
                {payment.status === 'succeeded' ? 'was made' : 'failed'}.
              </p>
            )}
          </>
        )}
      </div>
    </Page>
  );
}
