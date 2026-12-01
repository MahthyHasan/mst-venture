import type { Metadata } from 'next';
import { ForgotPassword } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Forgot password | MST Venture',
  robots: { index: false },
};

export default function ForgotPasswordRoute() {
  return <ForgotPassword />;
}
