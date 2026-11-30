import { MarketsFromApi, PageShell, Spinner } from '@mst/ui';
import { connection } from 'next/server';
import { Suspense } from 'react';

async function Markets() {
  // Load on each request, never while building.
  await connection();
  return (
    <MarketsFromApi baseUrl={process.env.API_URL ?? 'http://localhost:4000'} />
  );
}

export default function Home() {
  return (
    <PageShell title="MST Venture Driver" subtitle="Driver web app">
      <Suspense fallback={<Spinner label="Loading markets" />}>
        <Markets />
      </Suspense>
    </PageShell>
  );
}
