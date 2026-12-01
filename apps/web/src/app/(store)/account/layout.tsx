import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AccountShell } from '../../account-shell';

export const metadata: Metadata = {
  title: 'My account | MST Venture',
  robots: { index: false },
};

// The pages here need a signed-in customer and fill in after sign-in is read,
// so there is no shared shell to prefetch.
export const instant = false;

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <AccountShell>{children}</AccountShell>;
}
