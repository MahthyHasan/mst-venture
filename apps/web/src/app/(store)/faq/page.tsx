import type { Metadata } from 'next';
import { Faq } from '../../info-pages';

export const metadata: Metadata = {
  title: 'Questions and answers | MST Venture',
};

export default function Page() {
  return <Faq />;
}
