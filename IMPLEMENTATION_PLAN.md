# MST Venture: Implementation Plan

**Product:** Multi-country grocery commerce and delivery platform (Sri Lanka and Qatar)
**Starting point:** Empty repository
**Builder:** One developer using AI coding tools
**Date:** 26 November 2026
**Status:** Version 2

**Sources:**
- *Multi-Country Delivery System Analysis* ("Analysis")
- *Technical & Commercial Proposal v1.0*, 2 November 2026 ("Proposal")

---

## 1. Baseline decisions

| # | Topic | Decision | Differs from |
|---|---|---|---|
| D1 | Backend | **NestJS** (TypeScript), separate worker process | Analysis (Next.js backend) |
| D2 | Database | **MongoDB** | Proposal (PostgreSQL + Prisma) |
| D3 | Release 1 apps | **Customer website, management portal, web driver app** | Proposal (seven web apps) |
| D4 | Flutter | **Release 2:** customer and driver apps | Analysis (included from the start) |
| D5 | Launch | **Sri Lanka and Qatar together** | Proposal (one market first) |
| D6 | Team | **One developer with AI tools** | Proposal (eight people, 16-22 weeks) |
| D7 | Staff access | One portal with role-based modules (assumed) | Proposal (separate dashboards) |
| D8 | Languages | English and Arabic with right-to-left layout (assumed) | Proposal (also French and Spanish) |

D1-D6 are confirmed. D7 and D8 are assumptions to confirm in week 1.

Where the Proposal relies on PostgreSQL (row locks, foreign keys), this plan uses MongoDB transactions, conditional updates, unique indexes and application-level reference checks. The Proposal needs reissuing to match before it is signed.

---

## 2. Release scope

| Release 1 (both markets) | Release 2 |
|---|---|
| Identity, roles, audit | Flutter customer app |
| Markets, branches, warehouses, zones, slots | Flutter driver app, background location |
| Catalog, pricing, tax, basic coupons | CRM: segments, campaigns, Customer 360 |
| Inventory with batches, expiry, FEFO | Loyalty and referrals |
| Basic purchase orders and goods receipts | Supplier self-service |
| Cart, checkout, orders, refunds | Purchase invoices and supplier payments |
| Card provider per market, COD, bank transfer | Full financial ledger, expenses, profit reports |
| Picking, packing, substitutions | Wishlist, saved lists, subscriptions |
| Dispatch, web driver app, proof of delivery, COD | Advanced analytics and automation |
| Basic support tickets | |
| Sales, stock, delivery, payment and COD reports | |

### Limits of the web driver app

A browser app cannot reliably track location while the phone is locked or the app is in the background.

| Capability | Release 1 behaviour |
|---|---|
| Live location | Only while the driver app is open on screen; keep the screen awake where the phone supports it |
| Customer tracking | Status updates, plus a map with a "last updated" time |
| Job alerts | Web push where supported (on iPhone, only after adding to the home screen); SMS fallback |
| Offline use | Service worker and local queue for status, proof and COD records |
| Navigation | Opens the phone's maps app, which pauses location updates |

Tell operations about these limits before launch. Continuous tracking arrives with the Flutter driver app.

---

## 3. Architecture

```
 Customer web (Next.js)    Portal (Next.js)    Driver web app (Next.js PWA)
            \                    |                     /
             +-------------------+--------------------+
                                 |
                   apps/api  (NestJS, REST /api/v1, Socket.IO)
              auth guards, scoping, validation, rate limits
                                 |
                  packages/domain  (all business rules)
                                 |
        +------------------------+------------------------+
        |                        |                        |
  MongoDB replica set       Redis + BullMQ        Object storage (S3)
        |                        |
        +---- outbox ----> apps/worker  (NestJS, jobs and schedules)
```

**Rules**
1. A modular monolith. No microservices.
2. Business logic lives only in `packages/domain`, used by both API and worker. Clients never calculate authoritative price, tax, fee or stock.
3. Modules call each other through exported services, never another module's collections.
4. Redis is never the only record of work. Critical events go to `outboxEvents` in the same transaction as the business change.
5. The API is mobile-ready from the start: versioned, documented in OpenAPI, token-based. Flutter then needs no backend redesign.

### Technology

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo |
| Frontends | Next.js (App Router), TypeScript strict, Tailwind CSS, shared components in `packages/ui`, next-intl |
| API and worker | NestJS |
| Validation and docs | Zod schemas shared with frontends; OpenAPI generated from the shared route contracts |
| Database | MongoDB Atlas, Mongoose with strict schemas, migrate-mongo |
| Jobs and realtime | BullMQ, Redis, NestJS Socket.IO gateway |
| Auth | Short-lived JWT, rotating hashed refresh tokens, Argon2id, MFA for privileged staff |
| Search | MongoDB Atlas Search |
| Testing | Vitest, Testcontainers, Playwright, k6, OWASP ZAP |
| Hosting | Managed services only (database, Redis, containers, storage); region chosen after data-residency review |
| CI/CD | Docker, GitHub Actions |
| Monitoring | Sentry, hosted logs and uptime alerts |

Managed hosting and monitoring replace the Proposal's self-run Prometheus and Grafana, because one person cannot also operate infrastructure.

### Repository layout

```
mstventure/
├─ apps/
│  ├─ web/          # customer website
│  ├─ portal/       # management portal
│  ├─ driver/       # driver web app (PWA)
│  ├─ api/          # NestJS API
│  └─ worker/       # NestJS jobs and schedules
├─ packages/
│  ├─ domain/       # business modules
│  ├─ db/           # schemas, repositories, indexes, migrations, seeds
│  ├─ contracts/    # Zod schemas, shared types, API client
│  ├─ integrations/ # payment, SMS, email, maps, storage adapters
│  ├─ ui/           # shared React components
│  └─ config/       # lint, tsconfig, environment validation
├─ infra/
├─ docs/            # decisions, runbooks
├─ CLAUDE.md        # rules for AI coding tools
└─ .github/workflows/
```

Flutter apps are added under `apps/` in release 2.

---

## 4. Core design (settle before writing features)

### 4.1 Market resolution
- The **delivery destination** sets the market. IP, phone prefix and registration country never do.
- A signed-in buyer picks a saved address. A guest picks a destination country and area (or map pin).
- Zones are GeoJSON polygons with a `2dsphere` index. The API matches the point to a zone, then to a fulfilment location.
- The server resolves and validates the shopping context on every catalog, cart and checkout request.
- Carts are kept per buyer **per market**. Items never cross markets. An address change within a market revalidates stock, price and fee.

### 4.2 Money, quantity and time
- Money: `{ amount: integer minor units, currency: "LKR" | "QAR" }`. No floating point. Currency exponent lives in market configuration; rounding is defined once in `domain`.
- The Analysis examples show prices such as `450`; the schema stores this as `45000`.
- Quantity: integers in a base unit (piece, gram, millilitre).
- Time: UTC in storage; `Asia/Colombo` and `Asia/Qatar` for slots, cut-offs and reports.
- Tax: per market, inclusive or exclusive, snapshotted on each order line.

### 4.3 Key collections and indexes

| Collection | Required index or constraint |
|---|---|
| `users` | unique email and phone, normalized (partial index where optional) |
| `addresses` | `userId`; `2dsphere` on location |
| `deliveryZones` | `2dsphere` on polygon; `countryCode` |
| `productVariants` | unique `sku` |
| `productMarketSettings` | unique `(variantId, countryCode)` |
| `inventoryBalances` | unique `(variantId, warehouseId)` |
| `inventoryBatches` | `(variantId, warehouseId, expiryDate)` |
| `stockReservations` | `(status, expiresAt)`; `orderId` |
| `orders` | unique `orderNumber`; `(buyerUserId, createdAt)`; `(countryCode, branchId, status, createdAt)` |
| `idempotencyKeys` | unique `(userId, operation, key)` |
| `paymentWebhookEvents` | unique `(provider, eventId)` |
| `deliveryAssignments` | `(driverId, status)`; one active assignment per delivery |
| `outboxEvents` | `(status, nextAttemptAt)` |

Order numbers come from an atomic `counters` collection, one sequence per market and year.

Operational records carry `organizationId` and `countryCode`, plus `branchId` or `warehouseId` where relevant. Repositories require a **scope object** and apply these filters themselves.

### 4.4 Checkout and reservation
1. Check the idempotency key; return the earlier result if present.
2. Validate buyer, recipient, address, zone, fulfilment location and slot.
3. Recalculate prices, promotions, tax and delivery fee on the server.
4. In **one transaction**: conditionally decrement each stock balance (`availableQuantity >= requested`), create reservations and movements, take slot capacity (`remaining > 0`), create the order with snapshots, write the outbox event.
5. Retry transient transaction errors. Any failed condition aborts everything.
6. Start payment outside the transaction.
7. Confirm only on a verified provider event or an authorized COD or bank-transfer step.

- A worker releases expired reservations. Do **not** use a TTL index: it deletes the record without returning stock.
- If payment succeeds after expiry, try to reserve again; if that fails, refund and notify.
- FEFO allocation skips expired batches.

### 4.5 State machines
Order, payment and refund status are **separate fields**. Every transition is validated and appended to `orderEvents`.

```
pending_payment → confirmed → picking → packed → ready_for_dispatch
                → out_for_delivery → delivered → completed

pending_payment → expired | cancelled
confirmed / picking / packed → cancelled        (releases stock, refunds if paid)
out_for_delivery → delivery_failed → ready_for_dispatch | returned
```

### 4.6 Payments
- One adapter interface: create intent, verify webhook, fetch status, capture, refund, list settlements. Two real adapters (LK, QA) plus a mock for tests.
- Card data stays with the provider (hosted page or hosted fields).
- Verify signature, amount and currency. Idempotent handlers. Daily reconciliation.
- Orders are priced and charged in the destination currency. Order, payment and settlement currency are stored separately.
- Wallets only if a chosen provider includes them without separate work.
- Confirm each provider's partial capture and refund support before building substitutions.

### 4.7 Access control
Each sensitive request checks: authenticated → permission (`module.resource.action`) → country, branch or warehouse scope → record ownership → allowed in the current state. Implemented as NestJS guards plus repository scoping.

Seed these roles for release 1: Super Admin, Country Admin, Branch Manager, Order Manager, Warehouse Staff, Delivery Manager, Driver, Finance, Support Agent, Customer. Add the Proposal's remaining roles when their modules exist.

Recipients get a limited, expiring tracking link with no access to the buyer's account or payment data.

---

## 5. Phase plan

One developer works through these **in order**, finishing each feature end to end (database, API, screen, tests) before starting the next. Weeks assume full-time work.

### Phase 0: Foundation (weeks 1-3)
- [ ] Confirm D7, D8 and section 8
- [ ] Start long-lead items for **both** countries (section 7)
- [ ] Workflow maps: order, picking, delivery, refund, COD cash handover
- [ ] Monorepo, linting, type checks, environment validation, `CLAUDE.md`
- [ ] Local Docker services; CI; staging deployment
- [ ] API skeleton: errors, request IDs, logging, health check, OpenAPI
- [ ] Migration and seed tooling with LK and QA data
- [ ] Design system with right-to-left support
- [ ] Test browser location, camera and offline behaviour on real phones

**Exit:** one command starts the stack; a merge deploys to staging.

### Phase 1: Identity, access and markets (weeks 4-7)
- [ ] Registration, login, OTP, password reset, sessions
- [ ] Staff invitations, roles, scoped assignments, MFA
- [ ] Audit log, rate limiting
- [ ] Organizations, markets, branches, warehouses
- [ ] Portal shell with role-based navigation

**Exit:** tests prove staff of one country cannot read or change the other's records.

### Phase 2: Addresses, zones and catalog (weeks 8-12)
- [ ] Country-specific addresses, map pin, recipient details
- [ ] Zones, serviceability, fee rules, slots
- [ ] Categories, brands, products, variants, images
- [ ] Per-market availability, prices, tax, translations
- [ ] Bulk product import with validation report
- [ ] Search and shopping-context API

**Exit:** an LK or QA address returns only that market's products, prices and slots.

### Phase 3: Inventory and procurement basics (weeks 13-16)
- [ ] Balances, batches, expiry, append-only movements
- [ ] Reservations, expiry job, FEFO
- [ ] Adjustments with approval, transfers
- [ ] Suppliers, purchase orders, goods receipts
- [ ] Low-stock and expiry alerts

**Exit:** 100 concurrent requests for the last unit give exactly one reservation; balances reconcile with movements.

### Phase 4: Storefront and cart (weeks 17-21)
- [ ] Destination selector, browse, search, product pages
- [ ] Cart per market, coupons, account pages
- [ ] Mobile-first layout, Arabic, SEO pages

**Exit:** the full browse-to-cart journey works on phones and desktops for both markets.

### Phase 5: Checkout, orders and payments (weeks 22-28)
- [ ] Idempotent checkout and order state machine
- [ ] LK and QA card adapters, COD, bank-transfer verification
- [ ] Webhooks, reconciliation, cancellations, refunds
- [ ] Order management screens; email and SMS notifications

**Exit:** duplicate checkout, duplicate or forged webhook, wrong amount or currency, gateway timeout and late payment pass automated tests for both providers.

### Phase 6: Fulfilment (weeks 29-31)
- [ ] Pick lists, barcode entry, packing, labels
- [ ] Substitutions with buyer approval
- [ ] Variable-weight measurement and payment adjustment

**Exit:** a paid order reaches "ready for dispatch" with correct stock and money, including a substitution.

### Phase 7: Delivery and driver web app (weeks 32-36)
- [ ] Drivers, shifts, availability, manual assignment
- [ ] Driver PWA: assigned list, accept, pickup, navigation link
- [ ] Foreground location with consent and retention limit; customer tracking
- [ ] OTP, photo proof, failure and reschedule
- [ ] COD collection, handover, reconciliation
- [ ] Offline queue with idempotent sync

**Exit:** field tests succeed on Android and iPhone with poor connectivity; drivers see only their own deliveries.

### Phase 8: Support, reporting and hardening (weeks 37-41)
- [ ] Support tickets and refund requests
- [ ] Market and global reports, never adding LKR to QAR
- [ ] Excel and PDF finance exports
- [ ] Load, accessibility and end-to-end tests
- [ ] External security review and fixes
- [ ] Backup restore drill, alerts, runbooks

**Exit:** acceptance criteria in section 6 pass; no critical or high findings remain.

### Phase 9: Joint pilot and launch (weeks 42-46)
- [ ] Staff training and user acceptance testing in both countries
- [ ] Production data and opening stock for both
- [ ] Pilot in limited zones in each country, then wider release
- [ ] Monitoring and fixes

Each market has its own on/off flag. Both are planned to open together; if one country's provider, legal work or operations are late, the other can open without a code change.

---

## 6. Quality

### Acceptance criteria for release 1
- [ ] A buyer in Qatar orders Sri Lankan products to a Sri Lankan address, and the reverse
- [ ] Destination alone decides catalog, currency, stock and fees
- [ ] No overselling, duplicate orders or duplicate charges
- [ ] Reservations expire and release stock
- [ ] Order snapshots never change after catalog or address edits
- [ ] Card, COD and bank-transfer flows work in both markets, including refunds
- [ ] Orders reach the correct country's warehouse and drivers
- [ ] OTP or proof of delivery recorded; failed deliveries can be rescheduled
- [ ] Country, branch and role limits enforced by the backend; sensitive actions audited
- [ ] Buyers receive order notifications and tracking updates
- [ ] Reports reconcile with payment and COD records; global admins see both markets
- [ ] All three web apps work on their target screen sizes
- [ ] Backup restore tested

### Performance targets
API reads p95 < 300 ms; writes p95 < 500 ms excluding external providers; search p95 < 500 ms; dashboards < 3 s; 99.9% monthly availability as a target (one person cannot guarantee round-the-clock response). Design volume: 1,000-10,000 orders per month.

### Working safely with AI tools
- Write the rules from sections 3 and 4 into `CLAUDE.md`.
- Give the AI one small task with acceptance tests, not a whole module.
- Write or check the tests for money, stock, payments and permissions yourself.
- Read every change to authentication, authorization and payment code line by line.
- CI blocks merges on failed lint, type checks, tests, secret scan and dependency audit.
- Pay an independent person to review security before launch.

### Definition of done
Reviewed; indexes and migrations applied; OpenAPI updated; validation and scope tests pass; loading, empty and error states exist; tests pass; audit events recorded.

---

## 7. Long-lead items (start in week 1, both countries)

| Item | Why it can delay launch |
|---|---|
| Legal entity and merchant account per country | Needed for payment onboarding |
| Payment provider selection | Check foreign cards, refunds, partial capture, webhooks, settlement currency |
| SMS sender registration | OTP, including to numbers abroad |
| Privacy, consumer, tax and food-rule advice | Affects hosting region, invoices, consent |
| Product data, images, Arabic translations | Large manual effort; assign to someone other than the developer |
| Warehouses, drivers, zones, cash procedures | Needed for pilot in both countries |
| Security reviewer | Book ahead for Phase 8 |

App store accounts can wait until release 2 planning.

---

## 8. Open questions

| Question | Working assumption | Needed by |
|---|---|---|
| One account for both countries? | Yes | Week 2 |
| Pay in the buyer's own currency? | No, destination currency only | Week 3 |
| COD when the buyer is abroad? | Off by default, since the recipient would pay | Week 3 |
| Product scope | Groceries and household essentials | Week 3 |
| Who runs each country? | Separate country admins and teams | Week 3 |
| Third-party stores or delivery partners? | Not in release 1 | Week 3 |
| Payment provider in each country | Not chosen | Week 6 (sandbox access by week 18) |

---

## 9. Timeline, people and risks

### Estimate (start 30 November 2026, full-time)

| Milestone | Weeks | Approximate date |
|---|---|---|
| Release 1 as planned | 46 | mid-October 2027 |
| With 20% buffer | 55 | late December 2027 |
| Release 2 (Flutter apps, CRM and other items) | 20-30 more | 2028 |

These are rough planning estimates. Compare actual progress with the plan at the end of Phase 2 (week 12) and re-estimate. Part-time work extends the dates proportionally.

### Optional scope cuts

None of these are applied. Each moves work to release 2.

| Cut | Approximate saving | Cost to the business |
|---|---|---|
| Substitutions and variable weight | 2 weeks | Staff phone the buyer and refund manually; no weighed goods |
| Purchase orders (keep simple stock receipt) | 2 weeks | Procurement tracked outside the system |
| Support tickets (use email or a hosted helpdesk) | 2 weeks | No order context inside support |
| Bank transfer | 1 week | Card and COD only |
| Coupons | 1 week | No launch promotions |

All five save about 8 weeks.

### People still needed

AI tools do not replace: an operations contact in each country, someone to prepare product data, an Arabic reviewer, legal and tax advice, testers for the pilot, and the security reviewer. A part-time designer is recommended.

### Risks

| Risk | Mitigation |
|---|---|
| One developer unavailable | Documentation, runbooks, shared access to accounts, a named backup person |
| Schedule slip | Re-estimate at week 12; apply scope cuts early |
| Two launches at once | Per-market flags; pilot with limited zones |
| Payment onboarding delay | Apply in week 1; build against the mock adapter |
| Weak AI-generated code in critical areas | Tests, line-by-line review, external security review |
| Overselling or duplicate orders | Transactions, unique idempotency keys, concurrency tests in CI |
| Cross-country data leak | Mandatory scoping, authorization tests on every endpoint |
| Web driver app limits | Field test in Phase 0; bring the Flutter driver app forward if tracking is essential |

---

## 10. First two weeks

### Prerequisites
Node 22 LTS, pnpm 10, Git, Docker Desktop. Flutter is not needed until release 2.

### Bootstrap (run in the project folder)

```bash
git init
pnpm init
mkdir -p apps packages infra docs .github/workflows

pnpm create next-app@latest apps/web    --ts --tailwind --eslint --app --src-dir --use-pnpm
pnpm create next-app@latest apps/portal --ts --tailwind --eslint --app --src-dir --use-pnpm
pnpm create next-app@latest apps/driver --ts --tailwind --eslint --app --src-dir --use-pnpm

pnpm dlx @nestjs/cli new api    --directory apps/api    --package-manager pnpm --skip-git --strict
pnpm dlx @nestjs/cli new worker --directory apps/worker --package-manager pnpm --skip-git --strict
```

Then add `pnpm-workspace.yaml` listing `apps/*` and `packages/*`, remove nested lockfiles or workspace files the generators create, and give each app its own port. Convert the worker to a NestJS application context with no HTTP server.

### Local services (`infra/docker-compose.yml`)

```yaml
services:
  mongo:
    image: mongo:8
    command: ["--replSet", "rs0", "--bind_ip_all"]
    ports: ["127.0.0.1:27017:27017"]
    volumes: ["mongo_data:/data/db"]
    healthcheck:
      test: >
        mongosh --quiet --eval "try { rs.status() } catch (e) { rs.initiate({_id:'rs0', members:[{_id:0, host:'localhost:27017'}]}) }"
      interval: 5s
      retries: 20
  redis:
    image: redis:7-alpine
    ports: ["127.0.0.1:6379:6379"]
volumes:
  mongo_data:
```

Connection string for apps running on the host: `mongodb://localhost:27017/mstventure?replicaSet=rs0`. Local development only.

### Order of work

| Days | Deliverable |
|---|---|
| 1 | Long-lead applications sent; repository and workspaces |
| 2-3 | Shared configuration, `CLAUDE.md`, Docker services |
| 4-5 | Database package, first migration and seed |
| 6-7 | API skeleton, error format, logging, OpenAPI |
| 8-9 | CI and staging deployment |
| 10 | First vertical slice: list markets from MongoDB through the API to all three web apps |
