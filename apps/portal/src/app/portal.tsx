'use client';

import type { CountryCode, User } from '@mst/contracts';
import {
  Alert,
  Button,
  Icon,
  Logo,
  SignIn,
  Spinner,
  useIsBrowser,
  useSession,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { ActivityView } from './activity-view';
import { CatalogView } from './catalog-view';
import { CashView } from './cash-view';
import { CouponsView } from './coupons-view';
import { DispatchView } from './dispatch-view';
import { FulfilmentView } from './fulfilment-view';
import { InventoryView } from './inventory-view';
import { InviteAccept } from './invite-accept';
import { MessagesView } from './messages-view';
import { PaymentsView } from './payments-view';
import { MfaRequired, SecurityView } from './security-view';
import { SetupView } from './setup-view';
import { TeamView } from './team-view';
import { Overview } from './overview';
import { OrdersView } from './orders-view';
import { ProductsView } from './products-view';
import { API_URL, COUNTRY_NAMES, DEMO, type Scope } from './portal-shared';
import { StockView } from './stock-view';

type Page =
  | 'overview'
  | 'orders'
  | 'fulfilment'
  | 'dispatch'
  | 'cash'
  | 'products'
  | 'stock'
  | 'inventory'
  | 'activity'
  | 'catalog'
  | 'coupons'
  | 'payments'
  | 'team'
  | 'setup'
  | 'messages'
  | 'security';

const PAGES: { id: Page; label: string; icon: typeof Icon.home }[] = [
  { id: 'overview', label: 'Overview', icon: Icon.home },
  { id: 'orders', label: 'Orders', icon: Icon.list },
  { id: 'fulfilment', label: 'Fulfilment', icon: Icon.box },
  { id: 'dispatch', label: 'Dispatch', icon: Icon.pin },
  { id: 'cash', label: 'Cash', icon: Icon.tag },
  { id: 'products', label: 'Products', icon: Icon.box },
  { id: 'stock', label: 'Prices and stock', icon: Icon.tag },
  { id: 'inventory', label: 'Inventory', icon: Icon.box },
  { id: 'activity', label: 'Activity', icon: Icon.clock },
  { id: 'catalog', label: 'Catalog', icon: Icon.tag },
  { id: 'coupons', label: 'Discount codes', icon: Icon.tag },
  { id: 'payments', label: 'Payments', icon: Icon.tag },
  { id: 'team', label: 'Team', icon: Icon.user },
  { id: 'setup', label: 'Setup', icon: Icon.grid },
  { id: 'messages', label: 'Messages', icon: Icon.mail },
  { id: 'security', label: 'Security', icon: Icon.lock },
];

/** Only the group admin reads contact messages. */
const GROUP_ONLY: Page[] = ['messages'];
/** Group and country admins manage the team and the setup. */
const ADMIN_ONLY: Page[] = ['catalog', 'coupons', 'payments', 'team', 'setup'];

export function Portal() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-portal-session');

  if (!isBrowser) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner label="Loading" />
      </div>
    );
  }
  if (!user) return <SignedOut client={client} />;
  // Admins whose role needs two-step sign-in must set it up before anything else.
  if (user.mfaSetupRequired) return <MfaRequired client={client} user={user} />;
  // Keyed by user, so the next person starts with a fresh page and filter.
  return <Workspace key={user.id} client={client} user={user} />;
}

/** The sign-in screen, or the invitation page when a link was opened. */
function SignedOut({ client }: { client: SessionClient }) {
  const [token, setToken] = useState(() =>
    new URLSearchParams(window.location.search).get('invite'),
  );
  if (token) {
    return (
      <InviteAccept
        client={client}
        token={token}
        done={() => {
          // Takes the one-time link out of the address bar.
          window.history.replaceState(null, '', window.location.pathname);
          setToken(null);
        }}
      />
    );
  }
  return <SignInScreen client={client} />;
}

function SignInScreen({ client }: { client: SessionClient }) {
  return (
    <div className="grid flex-1 lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-linear-to-br from-primary to-emerald-900 p-12 text-on-primary lg:flex">
        <span className="flex items-center gap-2.5 text-lg font-bold">
          <span className="flex size-9 items-center justify-center rounded-xl bg-white/15">
            M
          </span>
          MST Venture
        </span>
        <div>
          <h1 className="text-4xl font-bold tracking-tight">
            Run every order, in every country.
          </h1>
          <p className="mt-3 max-w-md opacity-90">
            One workspace for the warehouse, dispatch and stock. Each team sees
            only its own country.
          </p>
        </div>
        <p className="text-sm opacity-70">Staff access only</p>
      </section>
      <section className="flex items-center justify-center p-6">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <Logo subtitle="Operations portal" />
          <SignIn client={client} demoAccounts={DEMO} />
        </div>
      </section>
    </div>
  );
}

function Workspace({ client, user }: { client: SessionClient; user: User }) {
  const [page, setPage] = useState<Page>('overview');
  const [scope, setScope] = useState<Scope>('all');

  const staffRoles = user.roles.filter((r) => r.role !== 'driver');
  const countries: CountryCode[] = staffRoles.some((r) => !r.countryCode)
    ? ['LK', 'QA']
    : [...new Set(staffRoles.flatMap((r) => r.countryCode ?? []))];

  const groupAdmin = user.roles.some((r) => r.role === 'super_admin');
  const admin = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );
  const warehouse = user.roles.some(
    (r) => r.role === 'warehouse_staff' || r.role === 'order_manager',
  );
  const dispatcher =
    admin || user.roles.some((r) => r.role === 'delivery_manager');
  const countsCash =
    dispatcher || user.roles.some((r) => r.role === 'warehouse_staff');
  const pages = PAGES.filter(
    (p) =>
      (groupAdmin || !GROUP_ONLY.includes(p.id)) &&
      (admin || !ADMIN_ONLY.includes(p.id)) &&
      (admin || warehouse || (p.id !== 'inventory' && p.id !== 'fulfilment')) &&
      (p.id !== 'dispatch' || dispatcher) &&
      // Dispatch has its own Cash tab, so only others get a page of it.
      (p.id !== 'cash' || (countsCash && !dispatcher)),
  );

  const nav = (
    <nav aria-label="Sections" className="flex gap-1 lg:flex-col">
      {pages.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-current={page === item.id ? 'page' : undefined}
          onClick={() => setPage(item.id)}
          className={`flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            page === item.id
              ? 'bg-primary-soft text-primary'
              : 'text-muted hover:bg-surface-muted hover:text-text'
          }`}
        >
          {item.icon()}
          {item.label}
        </button>
      ))}
    </nav>
  );

  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <aside className="flex flex-col gap-4 border-b border-border bg-surface p-4 lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:shrink-0 lg:border-e lg:border-b-0 lg:p-5">
        <div className="flex items-center justify-between">
          <Logo subtitle="Operations" />
          <Button
            variant="ghost"
            size="sm"
            className="lg:hidden"
            onClick={() => void client.signOut()}
          >
            Sign out
          </Button>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">{nav}</div>
        <div className="mt-auto hidden flex-col gap-3 rounded-2xl bg-surface-muted p-4 lg:flex">
          <div>
            <p className="font-semibold leading-tight">{user.name}</p>
            <p className="text-xs text-muted">
              {countries.map((c) => COUNTRY_NAMES[c]).join(' and ') ||
                'No access'}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void client.signOut()}
          >
            Sign out
          </Button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold tracking-tight">
            {PAGES.find((p) => p.id === page)?.label}
          </h1>
          {countries.length > 1 ? (
            <div
              role="group"
              aria-label="Country"
              className="flex rounded-xl border border-border bg-surface p-1"
            >
              {(['all', ...countries] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={scope === code}
                  onClick={() => setScope(code)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                    scope === code
                      ? 'bg-primary text-on-primary'
                      : 'text-muted hover:text-text'
                  }`}
                >
                  {code === 'all' ? 'Both countries' : COUNTRY_NAMES[code]}
                </button>
              ))}
            </div>
          ) : null}
        </header>

        {countries.length === 0 ? (
          <Alert tone="error" title="This account has no staff access." />
        ) : page === 'overview' ? (
          <Overview
            client={client}
            userId={user.id}
            scope={scope}
            open={setPage}
          />
        ) : page === 'orders' ? (
          <OrdersView client={client} userId={user.id} scope={scope} />
        ) : page === 'fulfilment' && (admin || warehouse) ? (
          <FulfilmentView client={client} user={user} scope={scope} />
        ) : page === 'dispatch' && dispatcher ? (
          <DispatchView client={client} user={user} scope={scope} />
        ) : page === 'cash' && countsCash ? (
          <CashView client={client} user={user} scope={scope} />
        ) : page === 'products' ? (
          <ProductsView
            client={client}
            userId={user.id}
            scope={scope}
            countries={countries}
            isSuperAdmin={user.roles.some((r) => r.role === 'super_admin')}
          />
        ) : page === 'stock' ? (
          <StockView client={client} userId={user.id} scope={scope} />
        ) : page === 'inventory' && (admin || warehouse) ? (
          <InventoryView client={client} user={user} scope={scope} />
        ) : page === 'catalog' && admin ? (
          <CatalogView client={client} user={user} />
        ) : page === 'coupons' && admin ? (
          <CouponsView client={client} user={user} countries={countries} />
        ) : page === 'payments' && admin ? (
          <PaymentsView client={client} user={user} countries={countries} />
        ) : page === 'team' && admin ? (
          <TeamView client={client} user={user} countries={countries} />
        ) : page === 'setup' && admin ? (
          <SetupView
            client={client}
            user={user}
            scope={scope}
            countries={countries}
          />
        ) : page === 'messages' && groupAdmin ? (
          <MessagesView client={client} userId={user.id} />
        ) : page === 'security' ? (
          <SecurityView client={client} user={user} />
        ) : (
          <ActivityView client={client} userId={user.id} scope={scope} />
        )}
      </main>
    </div>
  );
}
