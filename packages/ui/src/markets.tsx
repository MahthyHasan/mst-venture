import { ApiRequestError, createApiClient, type Market } from '@mst/contracts';
import { Alert, Badge, EmptyState } from './feedback.js';
import { Card } from './layout.js';

export interface MarketListLabels {
  open: string;
  closed: string;
  empty: string;
}

const englishLabels: MarketListLabels = {
  open: 'Open',
  closed: 'Not open yet',
  empty: 'No markets are set up',
};

export function MarketList({
  markets,
  labels = englishLabels,
}: {
  markets: Market[];
  labels?: MarketListLabels;
}) {
  if (markets.length === 0) return <EmptyState title={labels.empty} />;

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {markets.map((market) => (
        <li key={market.countryCode}>
          <Card>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{market.name}</h2>
              <Badge tone={market.isEnabled ? 'success' : 'neutral'}>
                {market.isEnabled ? labels.open : labels.closed}
              </Badge>
            </div>
            {/* Codes stay left to right inside Arabic text. */}
            <p className="text-sm text-muted">
              <bdi dir="ltr">
                {market.currency} · {market.timeZone}
              </bdi>
            </p>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/** Server component: loads the markets from the API and shows the result. */
export async function MarketsFromApi({ baseUrl }: { baseUrl: string }) {
  const result = await createApiClient({ baseUrl })
    .markets()
    .then(
      ({ markets }) => ({ markets }),
      (error: unknown) => {
        if (!(error instanceof ApiRequestError)) throw error;
        console.warn(`Markets request failed: ${error.code}`);
        return { markets: undefined };
      },
    );

  if (!result.markets) {
    return (
      <Alert tone="error" title="Markets are unavailable">
        The service cannot be reached. Reload the page to try again.
      </Alert>
    );
  }
  return <MarketList markets={result.markets} />;
}
