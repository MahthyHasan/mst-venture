import type { Metadata } from 'next';
import './globals.css';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: 'MST Venture',
  description:
    'Groceries delivered to your family in Sri Lanka and Qatar. Prices, stock and currency follow the delivery address.',
  openGraph: {
    type: 'website',
    siteName: 'MST Venture',
    title: 'MST Venture',
    description: 'Groceries delivered in Sri Lanka and Qatar.',
  },
  alternates: { canonical: '/' },
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
