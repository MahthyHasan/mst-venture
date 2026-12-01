import type { Metadata } from 'next';
import { VerifyCode } from '../../auth-pages';

export const metadata: Metadata = {
  title: 'Verify your code | MST Venture',
  robots: { index: false },
};

export default function VerifyRoute() {
  return <VerifyCode />;
}
