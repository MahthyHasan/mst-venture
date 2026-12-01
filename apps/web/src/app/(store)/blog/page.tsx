import type { Metadata } from 'next';
import { BlogList } from '../../info-pages';

export const metadata: Metadata = { title: 'Blog | MST Venture' };

export default function Page() {
  return <BlogList />;
}
