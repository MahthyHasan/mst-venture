import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ARTICLES } from '../../../content';
import { BlogArticle } from '../../../info-pages';

export function generateStaticParams() {
  return ARTICLES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({
  params,
}: PageProps<'/blog/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const article = ARTICLES.find((a) => a.slug === slug);
  return { title: article ? `${article.title} | MST Venture` : 'Blog' };
}

async function Article({ params }: Pick<PageProps<'/blog/[slug]'>, 'params'>) {
  const { slug } = await params;
  const article = ARTICLES.find((a) => a.slug === slug);
  if (!article) notFound();
  return <BlogArticle article={article} />;
}

export default function Page({ params }: PageProps<'/blog/[slug]'>) {
  // The address is only known per request, so it waits behind a fallback.
  return (
    <Suspense fallback={null}>
      <Article params={params} />
    </Suspense>
  );
}
