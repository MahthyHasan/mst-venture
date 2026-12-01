import type { Metadata } from 'next';
import { ContactPage } from '../../contact-form';

export const metadata: Metadata = { title: 'Contact us | MST Venture' };

export default function Page() {
  return <ContactPage />;
}
