import { Dashboard } from '../../account-pages';

// Opted out of instant-navigation checks: this page has no content to prefetch.
export const instant = false;

export default function AccountPage() {
  return <Dashboard />;
}
