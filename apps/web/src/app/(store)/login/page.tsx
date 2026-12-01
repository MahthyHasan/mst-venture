import type { Metadata } from 'next';
import { LoginPage } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Sign in | MST Venture',
  robots: { index: false },
};

export default function LoginRoute() {
  return <LoginPage />;
}
