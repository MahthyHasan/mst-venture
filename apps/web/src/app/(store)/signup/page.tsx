import type { Metadata } from 'next';
import { LoginPage } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Create an account | MST Venture',
  robots: { index: false },
};

export default function SignupRoute() {
  return <LoginPage creating />;
}
