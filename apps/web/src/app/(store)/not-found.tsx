import Link from 'next/link';
import { Page } from '../parts';

export default function NotFound() {
  return (
    <Page>
      <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-12 text-center">
        <p className="text-8xl font-bold text-primary">404</p>
        <h1 className="text-3xl font-bold">We could not find that page</h1>
        <p className="text-muted">
          The link may be old, or the page may have moved.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center rounded-lg bg-primary px-6 font-semibold text-accent"
        >
          Back to the home page
        </Link>
      </div>
    </Page>
  );
}
