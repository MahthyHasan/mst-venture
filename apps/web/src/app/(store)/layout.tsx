import type { ReactNode } from 'react';
import { StoreFooter } from '../footer';
import { StoreHeader } from '../header';
import { TrustBand } from '../home';
import { ConsentBanner } from '../analytics';
import { LocaleProvider } from '../i18n';
import { StoreProvider } from '../store';

export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <StoreProvider>
        <div className="flex min-h-dvh flex-1 flex-col bg-surface">
          <StoreHeader />
          <main className="flex flex-1 flex-col">{children}</main>
          <TrustBand />
          <StoreFooter />
          <ConsentBanner />
        </div>
      </StoreProvider>
    </LocaleProvider>
  );
}
