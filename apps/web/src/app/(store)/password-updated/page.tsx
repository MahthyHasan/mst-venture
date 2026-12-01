import type { Metadata } from 'next';
import { PasswordUpdated } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Password updated | MST Venture',
  robots: { index: false },
};

export default function PasswordUpdatedRoute() {
  return <PasswordUpdated />;
}
