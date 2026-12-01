import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CategoryPage } from '../../../category-page';

export async function generateMetadata({
  params,
}: PageProps<'/category/[name]'>): Promise<Metadata> {
  const { name } = await params;
  const title = `${decodeURIComponent(name)} | MST Venture`;
  return {
    title,
    description: `Shop ${decodeURIComponent(name)} delivered in Sri Lanka and Qatar.`,
    alternates: { canonical: `/category/${name}` },
  };
}

export default function Page() {
  return (
    <Suspense>
      <CategoryPage />
    </Suspense>
  );
}
