import type { Metadata } from 'next';
import { ResetPassword } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Reset password | MST Venture',
  robots: { index: false },
};

export default function ResetPasswordRoute() {
  return <ResetPassword />;
}
