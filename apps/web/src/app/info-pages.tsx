import { CategoryGlyph, Icon } from '@mst/ui';
import Link from 'next/link';
import {
  ARTICLES,
  FAQ,
  LEGAL_NOTE,
  type Article,
  type Section,
} from './content';
import { Benefits, Page } from './parts';

const tones: Record<string, string> = {
  Staples: 'from-amber-100 to-orange-50 text-amber-700',
  Dairy: 'from-sky-100 to-blue-50 text-sky-700',
  Fresh: 'from-emerald-100 to-lime-50 text-emerald-700',
  Drinks: 'from-orange-100 to-rose-50 text-orange-700',
  Household: 'from-violet-100 to-fuchsia-50 text-violet-700',
};

export function About() {
  const points = [
    [
      'Local in each country',
      'A team in Sri Lanka and a team in Qatar set the stock and prices, so what you see is what is on the shelf.',
    ],
    [
      'One account, two countries',
      'Shop for your own home or for family abroad. The delivery address decides the store and the currency.',
    ],
    [
      'Safe handover',
      'Every delivery needs a code only the recipient has, and payment is made in cash to the driver.',
    ],
  ];
  return (
    <Page crumbs={[{ label: 'About us' }]} title="About MST Venture">
      <section className="grid items-center gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-4 text-lg">
          <p>
            MST Venture is an everyday grocery store that delivers to your door
            in <strong>Sri Lanka</strong> and <strong>Qatar</strong>.
          </p>
          <p className="text-muted">
            We started with a simple idea: people who live in one country often
            buy groceries for family in another, and it should be as easy as
            shopping for yourself. Each country has its own stock, its own
            prices in its own currency, and its own drivers.
          </p>
          <div>
            <Link
              href="/shop"
              className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-primary px-6 font-semibold text-accent"
            >
              Start shopping {Icon.arrowUpRight({ width: 18, height: 18 })}
            </Link>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="flex min-h-72 items-center justify-center rounded-3xl bg-linear-to-br from-primary to-[#021f24] p-8"
        >
          <CategoryGlyph category="Fresh" className="size-56 text-accent" />
        </div>
      </section>

      <section aria-label="What we stand for">
        <ul className="grid gap-4 md:grid-cols-3">
          {points.map(([title, text]) => (
            <li
              key={title}
              className="rounded-2xl border border-border bg-primary-soft p-6"
            >
              <h2 className="mb-2 text-xl font-bold">{title}</h2>
              <p className="text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <Benefits />
    </Page>
  );
}

export function Faq() {
  return (
    <Page crumbs={[{ label: 'FAQ' }]} title="Questions and answers">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
        {FAQ.map((item) => (
          <details
            key={item.question}
            className="group rounded-2xl border border-border px-5 py-4 open:border-primary"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
              {item.question}
              {Icon.chevronDown({
                className: 'shrink-0 transition group-open:rotate-180',
              })}
            </summary>
            <p className="mt-3 text-muted">{item.answer}</p>
          </details>
        ))}
        <p className="mt-4 text-center">
          Still need help?{' '}
          <Link href="/contact" className="text-primary underline">
            Send us a message
          </Link>
        </p>
      </div>
    </Page>
  );
}

function ArticleArt({ article }: { article: Article }) {
  return (
    <div
      aria-hidden="true"
      className={`flex aspect-video items-center justify-center rounded-xl bg-linear-to-br ${tones[article.category] ?? ''}`}
    >
      <CategoryGlyph category={article.category} className="size-24" />
    </div>
  );
}

export function BlogList() {
  return (
    <Page crumbs={[{ label: 'Blog' }]} title="Blog">
      <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {ARTICLES.map((article) => (
          <li
            key={article.slug}
            className="flex flex-col gap-3 rounded-2xl border border-border p-4"
          >
            <ArticleArt article={article} />
            <h2 className="text-xl font-bold">
              <Link
                href={`/blog/${article.slug}`}
                className="hover:text-primary"
              >
                {article.title}
              </Link>
            </h2>
            <p className="flex-1 text-muted">{article.summary}</p>
            <Link
              href={`/blog/${article.slug}`}
              className="inline-flex items-center gap-1 font-semibold text-primary"
            >
              Read more {Icon.arrowUpRight({ width: 16, height: 16 })}
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function BlogArticle({ article }: { article: Article }) {
  const others = ARTICLES.filter((a) => a.slug !== article.slug).slice(0, 3);
  return (
    <Page crumbs={[{ label: 'Blog', href: '/blog' }, { label: article.title }]}>
      <article className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <ArticleArt article={article} />
        <h1 className="text-3xl font-bold tracking-tight">{article.title}</h1>
        {article.body.map((paragraph) => (
          <p key={paragraph} className="text-lg">
            {paragraph}
          </p>
        ))}
      </article>
      <section
        aria-label="More to read"
        className="mx-auto w-full max-w-3xl border-t border-border pt-6"
      >
        <h2 className="mb-3 text-xl font-bold">More to read</h2>
        <ul className="flex flex-col gap-2">
          {others.map((a) => (
            <li key={a.slug}>
              <Link href={`/blog/${a.slug}`} className="text-primary underline">
                {a.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}

export function Legal({
  title,
  crumb,
  sections,
}: {
  title: string;
  crumb: string;
  sections: Section[];
}) {
  return (
    <Page crumbs={[{ label: crumb }]} title={title}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <p
          role="note"
          className="rounded-lg border border-warning bg-warning-soft p-3 text-sm text-warning"
        >
          Draft for legal review. {LEGAL_NOTE}
        </p>
        {sections.map((section) => (
          <section key={section.heading}>
            <h2 className="mb-2 text-xl font-bold">{section.heading}</h2>
            {section.text.map((paragraph) => (
              <p key={paragraph} className="text-muted">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </div>
    </Page>
  );
}
