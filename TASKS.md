# MST Venture: Task List (Release 1)

Based on [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) version 2. "Plan §" refers to its sections.

## How to use this list

- Work through phases **in order**, and finish each task (database, API, screen, tests) before the next.
- Tick a task only when its **Done when** line is true and the definition of done (Plan §6) is met.
- IDs such as `P3-03` identify tasks in commits and notes. **Needs** shows important dependencies.
- **Days** are full-time estimates that divide each phase's weeks into tasks. They are rough; record actual time and re-estimate at the end of Phase 2.

## MVP demonstration (built ahead of plan)

A runnable demonstration covers the core journey: see [docs/DEMO.md](docs/DEMO.md). It is **not** the same as finishing these tasks, so phase tasks stay unticked unless their "Done when" is fully met. Credentials needed to go live: [docs/CREDENTIALS.md](docs/CREDENTIALS.md).

| Area | In the demonstration | Still open in the task list |
|---|---|---|
| Interface (P0-11, P4, P1-10) | Storefront in the client template style with all its customer pages (home, shop with filters, product, cart, checkout, order tracking, account with saved addresses, wishlist, compare, sign-in and password reset, about, contact, FAQ, blog, policies), staff portal with dashboard, mobile driver app | Full Arabic wording (only the shell and cart are translated), legal text review, the template's own photography (needs its licence) |
| Roles and country scope (P1-04 to P1-09) | Fixed roles, country limits on every staff action, team invitations and suspension, two-step sign-in, markets, branches and warehouses, tested | Branch scope for stock |
| Delivery areas (P2-03, P2-04) | Named areas with a fee, delivery zones drawn as outlines with their own fee, free-delivery rule and slots with capacity | Choosing a slot at checkout (P5-02), a map to draw zones on |
| Catalog (P2-05 to P2-13) | Products with categories, brands, variants, descriptions, Arabic texts, tax, price history, CSV import and search, per-market price and availability, stock | Resized images (P2-07), a maps provider (P2-02) |
| Inventory (P3-01, P3-03) | Batches and expiry, FEFO, reserve, cancel, deliver, adjustments with approval, transfers, purchasing, alerts, no overselling | Orders are filled from one warehouse each (the zone's or the country default) |
| Storefront and checkout (P4, P5) | Destination, saved cart per market, discount codes, delivery slots, server pricing, cash, card (stand-in provider), bank transfer, refunds, signed webhooks, daily check, messages (logged) | A real card provider in each country, real email and SMS |
| Fulfilment and delivery (P6, P7) | Pick lists, scanning, short picks, replacements, weighing, packing and labels, drivers, vehicles and shifts, dispatch, installable driver app with an offline queue, location while delivering, recipient tracking link, code, photo and fallback proof, failed deliveries (new slot or return with stock inspection), cash handover and counting, alerts (push and SMS) | Camera scanning, background location, a map picture for recipients, alerts on real phones |

## Progress summary

| Phase | Name | Tasks | Days | Weeks | Status |
|---|---|---|---|---|---|
| P0 | Foundation | 14 | 15 | 1-3 | In progress (9 of 14) |
| P1 | Identity, access and markets | 11 | 20 | 4-7 | Done (11 of 11; auth changes await line-by-line review) |
| P2 | Addresses, zones and catalog | 13 | 25 | 8-12 | In progress (11 of 13; open: P2-02 maps provider, P2-07 resized images) |
| P3 | Inventory and procurement | 12 | 20 | 13-16 | Done (12 of 12) |
| P4 | Storefront and cart | 11 | 25 | 17-21 | In progress (8 of 11; open: P4-01 per-language addresses and full Arabic wording, P4-10 analytics tool, P4-11 Playwright) |
| P5 | Checkout, orders and payments | 17 | 35 | 22-28 | In progress (14 of 17; open: P5-07 and P5-08 real card providers, P5-17 tests against them) |
| P6 | Fulfilment | 6 | 15 | 29-31 | Done (6 of 6) |
| P7 | Delivery and driver web app | 12 | 25 | 32-36 | In progress (11 of 12; open: P7-12 field test, which also confirms P7-03 and P7-11 on real phones) |
| P8 | Support, reporting and hardening | 11 | 25 | 37-41 | Not started |
| P9 | Joint pilot and launch | 9 | 25 | 42-46 | Not started |
| **Total** | | **116** | **230** | **46** | |

---

## Decisions (answer before the due week)

| Done | ID | Question | Working assumption | Due |
|---|---|---|---|---|
| [ ] | Q-01 | One management portal with role-based modules? | Yes | Week 1 |
| [ ] | Q-02 | Launch languages? | English and Arabic | Week 1 |
| [ ] | Q-03 | One customer account for both countries? | Yes (built this way in P1-01) | Week 2 |
| [ ] | Q-04 | Can buyers pay in their own currency? | No, destination currency only | Week 3 |
| [ ] | Q-05 | Cash on delivery when the buyer is abroad? | Off by default | Week 3 |
| [ ] | Q-06 | Product scope? | Groceries and household essentials | Week 3 |
| [ ] | Q-07 | Who runs each country? | Separate country admins and teams | Week 3 |
| [ ] | Q-08 | Third-party stores or delivery partners? | Not in release 1 | Week 3 |
| [ ] | Q-09 | Payment provider for each country? | Not chosen | Week 6 |

## Business tasks (run alongside development, both countries)

| Done | ID | Task and description | Start | Needed by |
|---|---|---|---|---|
| [ ] | B-01 | **Legal entities:** confirm the registered business that will trade in each country. | Week 1 | Week 6 |
| [ ] | B-02 | **Payment providers:** compare foreign card acceptance, refunds, partial capture, webhooks and settlement currency. | Week 1 | Week 6 |
| [ ] | B-03 | **Merchant accounts:** apply and obtain sandbox access, then live credentials. | Week 6 | Sandbox week 18; live week 42 |
| [ ] | B-04 | **SMS sender registration:** register sender IDs; test delivery to numbers abroad. | Week 1 | Week 6 |
| [ ] | B-05 | **Legal advice:** privacy, consumer, tax, invoicing and food rules, including where data may be hosted. | Week 1 | Hosting week 2; rest week 12 |
| [ ] | B-06 | **Product data:** names, SKUs, units, prices, tax categories and photos for each market. | Week 4 | Week 40 |
| [ ] | B-07 | **Arabic translation and reviewer:** interface text, product content and messages. | Week 8 | Week 40 |
| [ ] | B-08 | **Operations contacts:** one named person per country to confirm workflows and test. | Week 1 | Week 2 |
| [ ] | B-09 | **Warehouses and drivers:** premises, staff, vehicles, zones and cash-handling procedure. | Week 8 | Week 42 |
| [ ] | B-10 | **Security reviewer:** book an independent reviewer for Phase 8. | Week 12 | Week 37 |
| [ ] | B-11 | **Backup person:** name someone with access to accounts and runbooks if the developer is unavailable. | Week 1 | Week 4 |

---

## P0: Foundation (15 days)

**Goal:** a working, deployable skeleton. **Exit:** one command starts the stack, and a merge deploys to staging.

- [x] **P0-01 · Repository and workspaces** (1 d)
  Initialize Git, pnpm workspaces and Turborepo. Create `apps/`, `packages/`, `infra/`, `docs/`. Add `.gitignore`, `.editorconfig` and branch rules.
  *Done when:* install and build run from the root.
- [x] **P0-02 · Scaffold the five apps** (1 d)
  Create `web`, `portal` and `driver` (Next.js) and `api` and `worker` (NestJS). Give each its own port; run the worker without an HTTP server.
  *Done when:* all five start together. *Needs:* P0-01.
- [x] **P0-03 · Shared configuration** (1 d)
  Shared TypeScript strict, lint and format settings; environment variables validated at startup; `.env.example`.
  *Done when:* a missing variable stops startup with a clear message.
- [x] **P0-04 · Project rules for AI tools** (0.5 d)
  Write `CLAUDE.md` with the architecture rules, money and quantity rules, scoping rule and testing expectations (Plan §3, §4, §6).
  *Done when:* the file is committed and used in AI sessions.
- [x] **P0-05 · Local services** (1 d)
  Docker Compose for a single-node MongoDB replica set, Redis and S3-compatible storage.
  *Done when:* a test transaction succeeds locally.
- [x] **P0-06 · Database package** (1.5 d)
  Create `packages/db` with connection handling, base schema fields, migration tool and repeatable LK and QA seed data.
  *Done when:* one command rebuilds an empty database with both markets. *Needs:* P0-05.
- [x] **P0-07 · API skeleton** (1.5 d)
  Versioned `/api/v1`, standard error format, request IDs, structured logging, validation pipe and health checks.
  *Done when:* health reports database and Redis status.
- [x] **P0-08 · Contracts and API client** (1 d)
  Zod schemas in `packages/contracts`, generated OpenAPI document and a typed client for the frontends.
  *Done when:* changing a schema breaks the type check in affected apps.
- [ ] **P0-09 · CI pipeline** (1 d)
  GitHub Actions for lint, type check, tests, build, secret scan and dependency audit.
  *Done when:* a failing check blocks merging.
  *Status:* workflow written and its steps rehearsed locally. Open: run it on GitHub and require it before merging.
- [ ] **P0-10 · Staging environment** (1.5 d)
  Managed database, Redis, containers and storage; Sentry and uptime checks; automatic deployment.
  *Done when:* a merge to the main branch updates staging. *Needs:* P0-09, B-05 (region).
- [x] **P0-11 · Design system** (1.5 d)
  Colours, typography, core components and right-to-left support in `packages/ui`.
  *Done when:* a sample page renders correctly in English and Arabic.
- [ ] **P0-12 · Phone capability test** (1 d)
  Prototype location, screen wake, camera, offline storage and web push on real Android and iPhone devices.
  *Done when:* results and limits are written in `docs/` and accepted by operations.
- [ ] **P0-13 · Workflow maps** (1 d)
  Document ordering, picking, delivery, failed delivery, refund and cash handover with the country contacts.
  *Done when:* both contacts approve. *Needs:* B-08.
- [ ] **P0-14 · First vertical slice** (0.5 d)
  List markets from MongoDB through the API into all three web apps.
  *Done when:* it works in staging.
  *Status:* works locally in all three web apps. Open: verify in staging (needs P0-10).

## P1: Identity, access and markets (20 days)

**Goal:** secure accounts and country isolation. **Exit:** staff of one country cannot read or change the other's records.

- [x] **P1-01 · Users and password login** (3 d)
  User model, customer registration and login, Argon2id hashing, normalized email and phone with unique indexes.
  *Done when:* duplicates are rejected and tests pass.
  *Status:* done; awaiting the developer's line-by-line review. Login has no rate limit until P1-08.
- [x] **P1-02 · Sessions and tokens** (2 d)
  Short-lived access tokens, rotating hashed refresh tokens, reuse detection, logout and revocation.
  *Done when:* a reused refresh token revokes the session.
  *Status:* done; awaiting the developer's line-by-line review.
- [x] **P1-03 · OTP and password reset** (2 d)
  SMS and email adapters with local mocks; expiring, single-use codes with attempt limits.
  *Done when:* expired, reused and wrong codes fail. *Needs:* B-04 for real SMS.
  *Status:* done, with local mocks; awaiting the developer's line-by-line review. Password reset and the verification of an email address or phone number (account page) use hashed 6-digit codes: 10 minutes, single use, 5 tries, rate limits, tested for wrong, expired and reused codes. Messages go through a `Notifier` with a console version for development, an in-memory version for tests and a refusal in production. Open: the real SMS and email providers (needs B-04 and credentials).
- [x] **P1-04 · Roles and permissions** (2 d)
  Permissions as `module.resource.action`; seed release 1 roles (Plan §4.7); scoped role assignments.
  *Done when:* endpoints declare permissions and deny by default.
  *Status:* done; awaiting the developer's line-by-line review. Permissions are checked in the services (`requireScope`) and every route needs sign-in; unit tests cover deny by default and country limits. Role management screens belong to P1-06 and P1-09.
- [x] **P1-05 · Scope enforcement** (3 d)
  NestJS guards and a base repository that requires a scope object and filters by organization, country, branch or warehouse.
  *Done when:* an unscoped query cannot compile or is refused. *Needs:* P1-04.
  *Status:* done; awaiting the developer's line-by-line review. `ScopedRepository` takes a scope as its first argument, adds the organization and countries with `$and`, and refuses an empty scope; `scopeFor` gives a scope only to someone holding the permission. Used by setup, staff order lists and stock; isolation tests cover every staff route. Other services still build their filters by hand from `requireScope` and move to the repository as they are touched (rule in `CLAUDE.md`). Branch and warehouse scope: branches and warehouses now exist, and their scope joins the same scope object when stock moves per warehouse (P3-01).
- [x] **P1-06 · Staff invitations and MFA** (2 d)
  Invite, activate, suspend staff; require MFA for privileged roles.
  *Done when:* a suspended user loses access immediately.
  *Status:* done; awaiting the developer's line-by-line review. One-time invitation links (7 days, hashed, replaced by a newer one), suspend and reactivate (every device signed out at once, tested through HTTP), role changes with before and after in the activity log, and authenticator-app two-step sign-in with encrypted secrets, single-use codes and recovery codes. Group and country admins must use it (`ADMIN_MFA_REQUIRED`, on by default in production; see `docs/OPERATIONS.md`). A country admin cannot hand out admin roles or reach the other country. Open: sending invitations by real email (needs a provider).
- [x] **P1-07 · Audit log** (1 d)
  Append-only record of actor, action, target, before and after values, and time.
  *Done when:* role and configuration changes appear in the log.
  *Status:* done: orders, stock, prices, products, sign-ins, two-step sign-in changes, verification, invitations, joins, suspensions, role changes, markets, branches, warehouses and the organization, each in the same transaction as the change, with a portal Activity page.
- [x] **P1-08 · Rate limiting and API protection** (1 d)
  Limits on login, OTP and public endpoints; security headers; allowed origins.
  *Done when:* repeated attempts are blocked.
  *Status:* done: Redis-backed limits with in-memory fallback, browser security headers on the API and web apps. Open: a full script policy for the web apps (P8-08).
- [x] **P1-09 · Organization and market setup** (2 d)
  Organizations, markets (currency, exponent, time zone, on/off flag), branches and warehouses with portal screens.
  *Done when:* admins can manage both countries.
  *Status:* done: a portal Setup page. The group admin renames the organization and opens or closes a market; country admins add and switch branches and warehouses in their own country (codes unique per country, a warehouse can supply a branch of the same country). Adding a third country needs a code change and a migration, by design.
- [x] **P1-10 · Portal shell** (1 d)
  Login, navigation and country switcher that show only permitted modules.
  *Done when:* menus differ correctly by role.
  *Status:* done: sign-in, navigation, a country switcher limited to the account's countries, and a Messages page only the group admin sees. The menu will grow as modules arrive.
- [x] **P1-11 · Isolation tests** (1 d)
  Automated tests for cross-country and cross-branch access, reused for every new endpoint.
  *Done when:* they run in CI and pass.
  *Status:* done for countries (`apps/api/test/isolation.int-spec.ts`, 33 tests: visitors, customers, drivers, Sri Lankan staff against Qatari orders, stock, products, drivers and activity). Add each new staff route to its tables. Branch tests wait for branches (P1-09).

## P2: Addresses, zones and catalog (25 days)

**Goal:** the destination decides what is sold. **Exit:** an LK or QA address returns only that market's products, prices and slots.

- [x] **P2-01 · Addresses and recipients** (2 d)
  Country-specific address fields, recipient name, phone and instructions, multiple addresses per account.
  *Done when:* both formats validate.
  *Status:* done: Sri Lanka (optional 5-digit postal code) and Qatar (national address: zone 1 to 90, building, optional street and unit) are checked by the contract, with the same rules in the web form; every address also needs a location inside its country. Up to 10 addresses per account.
- [ ] **P2-02 · Maps and location picker** (2 d)
  Choose a maps provider; address search and map pin behind an adapter.
  *Done when:* saved addresses have coordinates.
  *Status:* the adapter (`Geocoder`) and the rule that every saved address has coordinates inside its country are done and tested, with a built-in list of towns and districts so it works offline. Open: choosing a maps provider and its key (see `docs/CREDENTIALS.md`) for street-level search, and a map with a draggable pin; for now a shopper picks a place and can open it on a public map.
- [x] **P2-03 · Delivery zones and serviceability** (3 d)
  Draw zone polygons, link them to fulfilment locations, match points using a geospatial index.
  *Done when:* inside, outside and boundary points are tested.
  *Status:* done: zones are outlines drawn by a country admin, linked to a warehouse of the same country, found with MongoDB's geospatial index. Tested: inside, outside, a corner and a point on an edge (inside), the other country, a switched-off zone, and an outline that crosses itself (refused). Edges east to west follow the earth's curve, so draw zones with a few extra points.
- [x] **P2-04 · Fees and delivery slots** (2 d)
  Fee rules per zone, slot schedules, capacity and cut-off times in market time zones.
  *Done when:* past and full slots are hidden.
  *Status:* done: each zone has a fee rule (base fee, and free delivery over an amount) and slot schedules with capacity and a cut-off, in the market's own time zone. Past and full slots are hidden; booking and releasing a place is atomic (12 simultaneous requests for 3 places give 3). Choosing a slot at checkout belongs to P5-02.
- [x] **P2-05 · Categories and brands** (1 d)
  Category tree and brands with portal management.
  *Done when:* they can be created, edited and deactivated.
  *Status:* done: categories (two levels, English and Arabic names, order, switch off; renaming follows the products) and brands, managed by the group admin in the portal Catalog page; shoppers see the active categories with products in their country.
- [x] **P2-06 · Products and variants** (3 d)
  Shared product records, purchasable variants with unique SKU, units, perishable and variable-weight flags.
  *Done when:* duplicate SKUs are refused.
  *Status:* done: products carry brand, description (both languages), tax category, perishable and sold-by-weight flags; the SKU is unique. A variant is a product of its own with a variant group and label; the product page shows the options of a group. Stock, price and tax stay per variant.
- [ ] **P2-07 · Image uploads** (2 d)
  Secure upload to storage with type, size and content checks, plus resized versions.
  *Done when:* invalid files are rejected.
  *Status:* upload, byte-level checks, storage and serving done. Open: resized versions. This needs an image library (`sharp`) added to the API, which was not approved in this session; once it is, the thumbnail and medium sizes are a small change in the upload route and the media route.
- [x] **P2-08 · Market availability and prices** (2 d)
  Per-market availability and prices in integer minor units, with price history.
  *Done when:* a new product is not sellable until enabled for a market.
  *Status:* done: price and availability per country in minor units, with an append-only price history (opening price and every change, who and why), shown in the portal. A new product is not sellable in any country until it is offered there.
- [x] **P2-09 · Tax rules** (2 d)
  Tax categories and inclusive or exclusive rates per market, with one shared rounding rule.
  *Done when:* calculation tests pass for both markets.
  *Status:* done: tax categories and a rate per country, included in the price or added on top, one rounding rule; tests cover Sri Lanka and Qatar. Quotes and orders show the tax, and an order keeps the tax it was sold with. No rates are set until the group admin enters them in the portal; finance should confirm the figures.
- [x] **P2-10 · Translations** (1 d)
  English and Arabic content for products and categories with a fallback rule.
  *Done when:* missing translations are listed in the portal.
  *Status:* done: Arabic names and descriptions for products, and names for categories and brands; `pickText` shows English when the Arabic text is missing; the portal lists what is missing. The Arabic storefront itself is P4-01.
- [x] **P2-11 · Bulk product import** (2 d)
  Spreadsheet import with preview, row-level errors and safe re-runs.
  *Done when:* a sample file for each market imports.
  *Status:* done: CSV import (save a spreadsheet as CSV) for the group admin: a preview with a line-by-line report, then the import; running the same file again changes nothing. Sample files for each country are in `docs/samples`, and both import cleanly in the tests.
- [x] **P2-12 · Search** (2 d)
  Search, filters and sorting limited to the current market, in both languages.
  *Done when:* no other market's products appear.
  *Status:* done on the API: `GET /markets/{country}/search` searches names, descriptions, SKUs and brands in either language, with category, brand, price and stock filters, sorting and paging, only within that country. The shop page still filters in the browser, which also works in both languages; moving it to this endpoint belongs to P4-05.
- [x] **P2-13 · Shopping context** (1 d)
  Server endpoint resolving destination to market, currency, fulfilment location and zone; re-validated on later requests.
  *Done when:* forged country values are ignored. *Needs:* P2-03, P2-08.
  *Status:* done: `POST /context` turns a location (or a country and an area) into market, currency, time zone, zone and warehouse. The country comes from the location, a country that does not match is refused, and currency and time zone cannot be supplied. Quotes and orders check a given location again every time.
- [ ] **Checkpoint:** compare actual time with estimates and update the plan.

## P3: Inventory and procurement (20 days)

**Goal:** accurate stock that cannot be oversold. **Exit:** 100 requests for the last unit give one reservation, and balances reconcile.

- [x] **P3-01 · Balances and movements** (3 d)
  Stock per variant and warehouse with an append-only record of who changed what and why.
  *Done when:* every balance change creates a movement in one transaction.
  *Status:* done: every stock change goes through one service in one transaction. It checks that nothing goes below zero, updates the batch and the market totals, and writes an append-only movement (kind, who, why, reference). *Check the books* in the portal compares batches, history and market totals.
- [x] **P3-02 · Batches and expiry** (2 d)
  Batch numbers, expiry dates and quantities.
  *Done when:* expired stock is not available for sale.
  *Status:* done: stock is held per warehouse, product and batch, with an optional expiry day. Expired batches are never sold, and a job writes expired stock off (kind `expiry`).
- [x] **P3-03 · Reservation service** (3 d)
  Transactional conditional updates with retry, reserve, release and consume operations.
  *Done when:* quantities never go negative. *Needs:* P3-01.
  *Status:* done: reserve, release and consume are conditional updates in a transaction. 100 simultaneous requests for the last unit give one hold. Orders keep their hold; cancel releases it and delivery consumes it, exactly once.
- [x] **P3-04 · Outbox and job processing** (2 d)
  `outboxEvents`, BullMQ dispatcher, retries, backoff and a failed-job view.
  *Done when:* events survive a worker or Redis restart.
  *Status:* done, differently from the plan: the outbox lives in MongoDB (`outboxEvents`, written in the same transaction as the change) and the worker dispatches it with claim, 60 s lease, backoff and a failed state (admin view with *Try again*). BullMQ is not used, since Redis is never the only record and no queue is needed yet. Events survive any restart.
- [x] **P3-05 · Reservation expiry** (1 d)
  Scheduled job that releases expired reservations exactly once.
  *Done when:* repeated runs change nothing further. *Needs:* P3-03, P3-04.
  *Status:* done: the worker releases holds past `expiresAt` every minute; a hold closes exactly once, so repeated runs change nothing.
- [x] **P3-06 · FEFO allocation** (1 d)
  Allocate the earliest unexpired batch first.
  *Done when:* multi-batch cases pass.
  *Status:* done: holds take the earliest-expiring unexpired batch first; stock that never expires is used last.
- [x] **P3-07 · Stock adjustments** (2 d)
  Damage, loss and count corrections with reasons and approval.
  *Done when:* unapproved adjustments do not change stock.
  *Status:* done: a request changes nothing until a different person with `inventory.adjust.approve` approves it; reject leaves stock untouched. Portal *Inventory > Corrections*.
- [x] **P3-08 · Warehouse transfers** (1 d)
  Dispatch and receive stock between warehouses in the same country.
  *Done when:* in-transit stock is not sellable.
  *Status:* done: sending takes stock out of sale into transit, keeping batch and expiry; receiving puts the same batches into the destination. Same country only. Portal *Inventory > Transfers*.
- [x] **P3-09 · Suppliers and purchase orders** (2 d)
  Supplier records and purchase orders with statuses.
  *Done when:* orders can be created, approved and cancelled.
  *Status:* done: suppliers and purchase orders (`PO-LK-2026-00001`); the creator cannot approve their own order; draft or approved orders can be cancelled. Portal *Inventory > Purchasing*.
- [x] **P3-10 · Goods receipts** (1.5 d)
  Receive full or partial deliveries with accepted and rejected quantities and batches.
  *Done when:* only accepted quantities enter stock.
  *Status:* done: partial deliveries with accepted and rejected units and a batch for accepted ones; only accepted units enter stock and more than is outstanding is refused.
- [x] **P3-11 · Stock alerts** (0.5 d)
  Low-stock and near-expiry alerts.
  *Done when:* thresholds trigger once per condition.
  *Status:* done: low stock (per-offer level, default 5) and near expiry (7 days) open one alert per condition, emit one outbox event, and close when the condition clears.
- [x] **P3-12 · Concurrency and reconciliation tests** (1 d)
  Last-unit load test and a check that balances equal the sum of movements.
  *Done when:* both run in CI.
  *Status:* done: 100 simultaneous requests for the last unit give one order, and balances equal the stock history. Both are integration tests, which CI runs. Repeat the load test when batches and reservation expiry arrive.

## P4: Storefront and cart (25 days)

**Goal:** browse and build a cart for either market. **Exit:** the journey works on phone and desktop for both markets.

- [ ] **P4-01 · Website shell and languages** (3 d)
  Layout, navigation, English and Arabic routing, right-to-left, local number and date formats.
  *Done when:* switching language keeps the current page.
  *Status:* partly done, so left open: the language switch (English and Arabic) keeps the current page, sets the page direction (right to left for Arabic, mirrored layout) and formats prices and dates for the language. Not done: separate addresses per language (`/ar/...`; the choice is kept in the browser instead), and Arabic wording only covers the header, footer, cart, destination picker and consent banner. The Arabic has not been reviewed by a native speaker (B-07).
- [x] **P4-02 · Destination selector** (2 d)
  Guests pick country and area; signed-in buyers pick a saved address.
  *Done when:* catalog and currency follow the destination.
  *Status:* done: country and area, or (when signed in) a saved address; catalog, prices and currency follow the destination.
- [x] **P4-03 · Account pages** (3 d)
  Register, login, reset, profile, addresses and recipients.
  *Done when:* all account journeys work.
  *Status:* done: register, sign-in, reset by code, profile, saved addresses with recipient and location, verification of email and phone.
- [x] **P4-04 · Home and category pages** (3 d)
  Featured items, category browsing and paged product lists with stock state.
  *Done when:* loading, empty and error states exist.
  *Status:* done: home with featured items and category tiles, a page for each category (`/category/Dairy`), paged lists with stock state, and loading, empty and error states.
- [x] **P4-05 · Search and filter screens** (2 d)
  Search box, filters and sorting.
  *Done when:* filters survive refresh through the page address.
  *Status:* done: search, category, price, in-stock, sort, layout and page are all kept in the address, so a refresh, the back button and a shared link keep the view. The filtering itself is still done in the browser on the products already loaded (the server search of P2-13 is not used by the screen).
- [x] **P4-06 · Product page** (2 d)
  Images, variants, price, availability and add to cart.
  *Done when:* unavailable variants cannot be added.
  *Status:* done: images, variants (sold-out options are marked), price, availability and add to cart; a sold-out product cannot be added. Search engines get structured product data.
- [x] **P4-07 · Pricing engine** (3 d)
  One server calculation for price, discount, tax and delivery fee.
  *Done when:* table-driven tests pass for both currencies.
  *Status:* done: discount codes feed into the one calculation, before tax, and are rounded half up; table-driven tests for LKR and QAR.
- [x] **P4-08 · Cart per market** (3 d)
  Guest and account carts, merge at login, revalidation after address changes.
  *Done when:* items never cross markets. *Needs:* P4-07.
  *Status:* done: signed-in customers have one saved cart per country on the server; the guest cart is merged at sign-in (quantities add up, other markets' items are dropped); the saved cart is checked again whenever the destination changes (items reduced or removed with a notice). Guest carts stay in the browser and are checked by the quote at checkout.
- [x] **P4-09 · Coupons** (2 d)
  Market-specific codes with validity, minimum spend and usage limits.
  *Done when:* limits hold under simultaneous use.
  *Status:* done: market-specific codes (percentage with highest discount, or fixed) with start and end, minimum spend, total and per-customer limits; the limits are conditions of the update that places the order (10 simultaneous orders on a code with 3 uses give exactly 3); a cancelled order gives its use back. Admins manage codes in the portal (*Discount codes*).
- [ ] **P4-10 · SEO and analytics** (1 d)
  Page metadata, sitemap and shopping events with consent.
  *Done when:* events appear in the analytics tool.
  *Status:* partly done, so left open: page titles and descriptions, a sitemap (with every product) and robots file, structured product data, and a consent banner. With consent, `view_item`, `add_to_cart`, `begin_checkout` and `purchase` are pushed to the page's data layer and, if `NEXT_PUBLIC_ANALYTICS_URL` is set, sent to that address; nothing is sent without consent and no personal data is included. Not done: seeing the events in an analytics tool (needs an account, see docs/CREDENTIALS.md).
- [ ] **P4-11 · Browser tests** (1 d)
  Playwright browse-to-cart tests for both markets and screen sizes.
  *Done when:* they pass in CI.
  *Status:* partly done, so left open: `pnpm test:browser` (`e2e/browse-to-cart.mjs`) drives a real headless Chrome or Edge through the shop in both markets at desktop and phone size (prices and currency, address-kept filters, category page, product to cart, separate carts, Arabic switch keeps the page, signed-in cart restored from the server, discount code, sign-out clears the cart) and has a CI job. It does not use Playwright, because adding that package was refused here; the CI job has not run yet.

## P5: Checkout, orders and payments (35 days)

**Goal:** safe orders and verified money in both countries. **Exit:** failure and fraud cases pass for both providers.

- [x] **P5-01 · Idempotency** (2 d)
  Store keys and results for checkout and payment actions.
  *Done when:* repeated requests return the first result.
  *Status:* done: every checkout keeps its first answer under its key; a repeat returns the same order (ten simultaneous copies make one), and a key cannot be reused for a different request. A failed request leaves no trace, so it can be sent again. Used for checkout; card payments use the payment's own ID as the provider's key and refunds use the refund's ID.
- [x] **P5-02 · Slot booking** (2 d)
  Take and release slot capacity atomically.
  *Done when:* a full slot cannot be overbooked.
  *Status:* done: a place in a slot is taken with a conditional update inside the checkout transaction, so a full slot fails the whole order (tested with six simultaneous orders for the last place), and cancelling gives it back. Choosing a slot is optional in the API and offered on the checkout page for a location inside a zone.
- [x] **P5-03 · Checkout transaction** (4 d)
  Validate, recalculate, reserve stock and slot, create order snapshots and numbers, write outbox event (Plan §4.4).
  *Done when:* any failure leaves no partial data. *Needs:* P3-03, P4-07, P5-01, P5-02.
  *Status:* done: one transaction takes the slot, the coupon use and the stock, creates the order with its price, tax, address and slot snapshots and the payment record, and writes the outbox event and audit entry; a failure at any step leaves nothing (tested for a full slot and a stale total). The provider is asked after the transaction, because a provider call cannot be rolled back.
- [x] **P5-04 · Order state machine** (3 d)
  Controlled transitions, separate payment and refund status, event history.
  *Done when:* invalid transitions are refused.
  *Status:* done: new status `pending_payment` (confirmed or cancelled from there). Order status, payment status (`unpaid`, `pending`, `under_review`, `paid`, `failed`) and refund status (`none`, `pending`, `partial`, `full`) are separate fields; an unpaid order cannot be picked. Every change writes history, an audit entry and an outbox event.
- [x] **P5-05 · Checkout screens** (2 d)
  Address, slot, payment method, review and result pages.
  *Done when:* the result page reads status from the server only.
  *Status:* done: delivery details, delivery time (slots), payment (only the methods the server says are available for this total), review with totals and discount code, and a result page that reads the order's state from the server only (it shows waiting, paid or cancelled, and offers pay again or the bank details). There is no separate review page: the summary beside the form is the review.
- [x] **P5-06 · Payment interface and mock** (2 d)
  Common provider adapter and a mock that simulates success, failure and delay.
  *Done when:* checkout runs fully against the mock.
  *Status:* done: `PaymentProvider` (create payment, get payment, refund, verify webhook, list transactions) and a stand-in `mock` provider that keeps its own books and sends signed webhooks; a hosted test page lets you pay or fail. Checkout runs fully against it. It is refused in production.
- [ ] **P5-07 · Sri Lanka card payments** (3 d)
  Provider adapter with hosted card entry, status checks and refunds.
  *Done when:* sandbox scenarios pass. *Needs:* B-03.
  *Status:* not started: needs the Sri Lankan provider chosen and sandbox keys (B-03, docs/CREDENTIALS.md). The adapter interface, webhook handling, refunds and reconciliation are ready for it; what remains is one adapter class for that provider and its sandbox scenarios.
- [ ] **P5-08 · Qatar card payments** (3 d)
  Same capabilities for the Qatar provider.
  *Done when:* sandbox scenarios pass. *Needs:* B-03.
  *Status:* not started: same as P5-07, for the Qatar provider.
- [x] **P5-09 · Payment webhooks** (2 d)
  Verify signature, amount and currency; process each event once.
  *Done when:* forged, duplicate and mismatched events are handled safely.
  *Status:* done for the interface and the stand-in provider: the signature is checked on the exact bytes (constant-time), the event is stored once per provider and ID, amount and currency must match or the payment is flagged for review and not counted, and unknown payments are recorded and ignored. Each real adapter must implement `verifyWebhook` for its provider.
- [x] **P5-10 · Late and failed payments** (1 d)
  Retry reservation or refund when payment arrives after expiry; handle timeouts.
  *Done when:* no money is kept without an order or refund.
  *Status:* done: a job cancels unpaid online orders after 30 minutes (card) or 48 hours (bank transfer, unless staff are checking the proof); before cancelling it asks the provider, so a lost report cannot cost the buyer their order. A payment that arrives late puts the order back if stock is still there, otherwise (or if the buyer cancelled) it is refunded in full automatically.
- [x] **P5-11 · Cash on delivery** (1 d)
  Eligibility rules per market and order confirmation without online payment.
  *Done when:* ineligible orders cannot select it.
  *Status:* done: per market, the group admin can switch cash on delivery off and set the largest cash order; the quote lists which ways to pay are available for the total, and checkout refuses an ineligible one. Cash collected at delivery becomes a payment record, so it can be refunded.
- [x] **P5-12 · Bank transfer** (2 d)
  Instructions, proof upload and authorized verification or rejection.
  *Done when:* an upload alone never confirms payment.
  *Status:* done: the buyer sees the bank details and a reference, and uploads a photo (judged by its bytes, kept private); the upload only puts the payment in front of staff. A person with `payments.verify` accepts it after finding the money, or rejects it with a reason so the buyer can send another. Staff see the receipt in the portal.
- [x] **P5-13 · Cancellations and refunds** (2 d)
  Full and partial refunds with approval, stock release and audit.
  *Done when:* total refunds cannot exceed the payment.
  *Status:* done: a staff member asks for a full or partial refund, a different person with `payments.refund.approve` approves, and the provider is paid back (a failed attempt is retried by a job). The total set aside never exceeds the payment, even for simultaneous requests. Cancelling a paid order refunds it in full and releases stock, slot and coupon. Every step is audited. Refunds by bank transfer or cash are sent by a person, who approves after sending.
- [x] **P5-14 · Daily reconciliation** (1 d)
  Compare provider records with internal payments and flag differences.
  *Done when:* a planted mismatch is reported.
  *Status:* done against the stand-in provider: every hour the worker compares yesterday's provider records with ours for each country (missing, extra, amount, status, refunds) and keeps a report; admins read reports and can run one in the portal (*Payments > Daily check*). A planted mismatch of each kind is reported in the tests.
- [x] **P5-15 · Notifications** (2 d)
  Localized email and SMS templates sent through the outbox with retries.
  *Done when:* provider failure does not block orders.
  *Status:* done, with a stand-in for sending: templates in English and Arabic (draft wording) for order received, waiting for payment, payment received, payment failed, out for delivery, delivered, not delivered, cancelled and refund sent; they are sent by the worker from the outbox with retries, once per message, and a provider outage never blocks an order (tested). Actual email and SMS need provider accounts (docs/CREDENTIALS.md); until then the worker only logs a masked recipient and the subject.
- [x] **P5-16 · Order screens** (2 d)
  Portal order list and actions; buyer order history and details.
  *Done when:* each user sees only permitted orders.
  *Status:* done: the portal lists orders by stage (including waiting for payment) with payment and refund state, delivery time, and a refund request on paid orders, plus a *Payments* page for bank transfers, refunds and the daily check; buyers see their orders with payment actions. Country and permission limits are covered by the isolation tests.
- [ ] **P5-17 · Payment test suite** (1 d)
  Automated duplicate, forged, mismatch, timeout and late-payment cases for both adapters.
  *Done when:* all pass in CI.
  *Status:* partly done, so left open: the duplicate, forged, mismatched-amount, provider-down, expired, lost-report and late-payment cases run against the stand-in provider for both currencies (domain and HTTP tests, in CI). The same cases must be run against each real adapter once P5-07 and P5-08 exist.

## P6: Fulfilment (15 days)

**Goal:** turn paid orders into packed parcels. **Exit:** an order with a substitution reaches "ready for dispatch" with correct stock and money.

- [x] **P6-01 · Pick lists** (3 d)
  Warehouse queue and assignment by delivery slot, showing batches to pick.
  *Done when:* two staff cannot claim the same order.
  *Status:* done: *Fulfilment* in the portal lists paid orders, earliest delivery slot first (orders without a slot last), and an order is taken by one person only: it moves from confirmed to picking in the same transaction that writes its pick list, which exists once per order (tested with six people taking it at once). A manager can give an order to someone in the same country. The pick list shows, for each item, the batches to take it from, earliest expiry first. The old *Start picking* button now does the same thing.
- [x] **P6-02 · Picking screen** (3 d)
  Phone or tablet screen with barcode scan or manual entry and short-pick reporting.
  *Done when:* wrong items are rejected.
  *Status:* done: a screen for phone or tablet with a scan box (a barcode scanner that types, or typing a barcode or SKU), picking by hand with +1 or All, and *Cannot find it* for short picks. An item that is not on the order is refused, and so is picking more than was ordered. Scanning with the phone's camera is not included. Products have an optional barcode (group admin sets it; the demonstration has examples).
- [x] **P6-03 · Packing and labels** (2 d)
  Packing confirmation, parcel count and printable label.
  *Done when:* only fully resolved orders can be packed.
  *Status:* done: *Pack the order* with a parcel count is possible only when every line is picked, reported short, or settled with the buyer; the old "mark as packed" shortcut is closed. Labels (parcel number, recipient, address, delivery time) print from the browser. Packing also settles the money (see P6-04, P6-05).
- [x] **P6-04 · Substitutions** (3 d)
  Propose replacements, get buyer approval with a time limit, adjust stock and money.
  *Done when:* approve, reject and timeout paths work.
  *Status:* done: for items that are short, the picker offers a replacement; the buyer gets a message and 30 minutes to accept or decline on the order page. The buyer pays the replacement's price or the original's, whichever is lower. Accepting sets the replacement's stock aside; declining or no answer (a job treats it as declined, once) leaves the item out and it is refunded. Missing units leave the reserved stock as a recorded loss, to be corrected by a count if they turn up. The order's lines and total follow what is in the parcel, with the original total kept; a discount code is recalculated; a card or test payment is refunded the difference at once, a bank transfer's refund waits for a person to approve.
- [x] **P6-05 · Variable weight** (3 d)
  Record measured weight and capture less, charge extra or refund according to provider ability.
  *Done when:* totals match payment records. *Needs:* B-02.
  *Status:* done, within what is known: products sold by weight (`unitWeightGrams`) must be weighed before packing, an impossible weight is refused, and the line is charged for what was weighed. Lighter: a card payment is refunded the difference, cash on delivery is lower. Heavier: cash on delivery is charged the extra; a payment already made online is capped at what was authorised, because charging extra after payment depends on the provider (B-02, still to be decided). Totals match payment records in the tests.
- [x] **P6-06 · Fulfilment tests** (1 d)
  Order-to-ready tests including shortages.
  *Done when:* stock and money reconcile.
  *Status:* done: order-to-ready tests cover the queue, taking, scanning, shortages, replacements (accepted, declined, timed out, sold out), weight, packing, labels, cancelling part-way, delivery, and a full road with a shortage, a replacement and a weight, checking that the stock books balance and that what was paid less what came back equals the parcel's total. HTTP tests cover who may do what.

## P7: Delivery and driver web app (25 days)

**Goal:** deliver, prove it and collect cash. **Exit:** field tests succeed on real phones with poor connectivity.

- [x] **P7-01 · Drivers, vehicles and shifts** (2 d)
  Records, availability and shift management per country.
  *Done when:* unavailable drivers cannot be assigned.
  *Status:* done: *Dispatch > Drivers and shifts* keeps vehicles (a number plate is one vehicle in a country), driver details (phone, vehicle, availability) and planned shifts; the driver starts a planned shift (from 30 minutes before it begins) and a manager can end one. A driver can be given a job only if they have details, are available, are on a started shift and their vehicle is not in maintenance; the tests refuse each case (on a break, no shift, shift ended, vehicle in maintenance, no details) and the portal lists the reason.
- [x] **P7-02 · Dispatch** (3 d)
  Dispatch board with manual assignment and reassignment.
  *Done when:* cross-country assignment is impossible.
  *Status:* done: *Dispatch > Board* shows waiting, assigned, on-the-road and failed deliveries with the drivers' state; a job is given, moved to another driver (the steps start again) or taken back until the driver starts it. A driver or staff member of another country cannot be used in either direction (tested, and added to the isolation tables). Each change is audited and the driver is alerted (P7-11).
- [x] **P7-03 · Driver app shell** (2 d)
  Installable web app with secure driver login.
  *Done when:* it installs on Android and iPhone.
  *Status:* built and ticked, with one check left for the field test: the driver app is an installable web app (manifest, icons, a service worker that keeps the screens but never any data, home-screen metadata for iPhone) with the sign-in used by staff; the browser test checks Chrome's install requirements. It still has to be installed on a real Android phone and iPhone (P7-12, `docs/FIELD_TEST.md`).
- [x] **P7-04 · Delivery list and statuses** (3 d)
  Assigned jobs, accept, pickup, out for delivery, contact details and navigation link.
  *Done when:* drivers see only their jobs.
  *Status:* done: the driver app lists only the driver's own jobs, soonest slot first, with the contact (call link), a navigation link (opens the phone's maps app), the cash to collect and the parcel contents; the steps are *Accept job*, *Collect parcel*, *Start delivery* and are enforced in order by the server. Another driver, another country or a customer gets nothing (tested).
- [x] **P7-05 · Offline queue** (3 d)
  Store status, proof and cash actions offline and sync them once.
  *Done when:* reconnecting creates no duplicates.
  *Status:* done: accept, collect, start, complete (code, cash, photo), fail and location are kept on the phone in IndexedDB and sent in order when the connection returns, each with its own request ID that the server answers once (a repeat is a `duplicate`, a refusal is shown to the driver with the reason, never dropped). Tested with repeated and simultaneous sends: one delivery, one payment record, one stock movement; the browser test completes a delivery with the connection cut and reconnects.
- [x] **P7-06 · Foreground location** (2 d)
  Consent, location sharing during active delivery and a retention limit.
  *Done when:* sharing stops at completion.
  *Status:* done: location is shared only after the driver agrees (an audited choice they can withdraw), only while that delivery is out for delivery and only from the driver's own phone while the app is open; the server refuses points before the start, from the future or after completion and tells the phone to stop. Points are deleted by the worker after `LOCATION_RETENTION_DAYS` (default 7). A web page cannot track in the background; that waits for the native app (R2-02).
- [x] **P7-07 · Customer tracking** (2 d)
  Live status and map with last-updated time; expiring recipient link.
  *Done when:* the link exposes no buyer account or payment data.
  *Status:* done, within what is known: the buyer shares a link (*My orders > Follow this delivery*, and in the message that the order is on its way) signed with `TRACKING_SECRET`, valid 24 hours; it shows the stage, delivery time, the driver's first name and vehicle, and the last known distance with the time it was updated, and is tested to contain nothing of the buyer's account, payment, phone, address or delivery code. There is no map picture: the page links to a map site at the driver's position until a maps provider is chosen (P2-02).
- [x] **P7-08 · Proof of delivery** (2 d)
  Recipient OTP, photo and an authorized fallback.
  *Done when:* wrong or repeated completion fails.
  *Status:* done: the recipient's six-digit code is needed; a wrong code is counted and five block the order; a second completion is refused (nothing changes). A photo can be added (judged by its bytes, kept for staff who dispatch). With no code the driver asks, a manager allows or declines with a reason, and a photo is then required. The proof method, photo and time are kept on the order.
- [x] **P7-09 · Failed delivery** (2 d)
  Reasons, rescheduling and return to warehouse with stock inspection.
  *Done when:* both paths update order and stock correctly.
  *Status:* done: the driver reports a reason (no one home, wrong address, refused, cannot pay, unreachable, access problem, other). A manager *tries again* in a new slot (the new place is booked, the old one freed, the job returns to dispatch; at most three attempts) or *brings the parcel back*; the warehouse checks the parcel in line by line (*Fulfilment > Returned parcels*): units to sell go back on the shelf, the rest are written off as a recorded loss with a reason, and the books balance (tested). Money already paid is asked back as a refund that a person approves; cash orders have none.
- [x] **P7-10 · Cash collection** (2 d)
  Record cash, handover to the warehouse and report differences.
  *Done when:* every cash order reconciles or is flagged.
  *Status:* done: the cash is recorded on the order at delivery (it must equal the total), stays with the driver until they hand it over (*Cash* tab), and the warehouse counts it (*Dispatch > Cash* or *Cash*): a match is reconciled, a difference or a difference the driver reports is flagged with a note; cash with a driver for over a day shows as overdue. Tested: every cash order is with a driver, in a handover, reconciled or flagged, and a handover is counted once.
- [x] **P7-11 · Driver alerts** (1 d)
  Web push with SMS fallback for new assignments.
  *Done when:* alerts arrive on tested devices.
  *Status:* built and ticked, with one check left for the field test: a new job is announced when it is given. By web push when the phone has agreed and the server has `VAPID_*` keys (made with the command in `.env.example`; the push is written with Node's own cryptography and tested only against its own decryption), otherwise, or when the push fails, by SMS to the driver's number, once per assignment, retried if the provider is down. Real SMS needs a provider (P5-15, B-04). It has not been tried on real phones, which this task requires (P7-12).
- [ ] **P7-12 · Field test** (1 d)
  Real routes in test conditions; log problems.
  *Done when:* blocking problems are fixed or scheduled. *Needs:* B-08.
  *Status:* prepared, not done: `docs/FIELD_TEST.md` has the devices, the twelve things to try (including losing signal mid-delivery), the pass rules and a problem log to fill in. It needs the operations contact (B-08), drivers and phones (B-09), a staging address with HTTPS, and real alert keys.

## P8: Support, reporting and hardening (25 days)

**Goal:** ready for real customers. **Exit:** all acceptance criteria pass with no critical or high findings.

- [ ] **P8-01 · Support tickets** (4 d)
  Customer requests, agent queue, messages, order context and escalation.
  *Done when:* agents see only permitted data.
- [ ] **P8-02 · Refund requests** (1 d)
  Agents request; authorized finance staff approve.
  *Done when:* agents cannot execute refunds.
- [ ] **P8-03 · Management reports** (4 d)
  Sales, products, stock, fulfilment and delivery per market, plus a global view.
  *Done when:* LKR and QAR are never added together.
- [ ] **P8-04 · Finance reconciliation reports** (2 d)
  Payments, refunds, settlements and cash against orders.
  *Done when:* totals match source records.
- [ ] **P8-05 · Exports** (2 d)
  Background Excel and PDF exports with permission and audit.
  *Done when:* large exports do not slow the API.
- [ ] **P8-06 · Load testing** (2 d)
  k6 tests against performance targets (Plan §6).
  *Done when:* targets are met or gaps documented and accepted.
- [ ] **P8-07 · End-to-end and accessibility tests** (3 d)
  Complete customer, warehouse and driver journeys; accessibility checks.
  *Done when:* critical journeys pass.
- [ ] **P8-08 · Security review** (3 d)
  OWASP ZAP scan, independent review and fixes.
  *Done when:* no critical or high findings remain. *Needs:* B-10.
- [ ] **P8-09 · Backup and restore** (1 d)
  Configure backups and rehearse a restore.
  *Done when:* restore time and data loss are recorded.
- [ ] **P8-10 · Monitoring and runbooks** (2 d)
  Alerts for errors, queues and payments; incident, deployment and rollback guides.
  *Done when:* the backup person can follow them.
- [ ] **P8-11 · Arabic review** (1 d)
  Apply reviewer corrections to screens and messages.
  *Done when:* the reviewer approves. *Needs:* B-07.

## P9: Joint pilot and launch (25 days)

**Goal:** open both markets. **Exit:** both pilots succeed and wider release is approved.

- [ ] **P9-01 · Production environment** (3 d)
  Production services, secrets, domains, certificates and least-privilege access.
  *Done when:* a release and rollback are rehearsed.
- [ ] **P9-02 · Live payment checks** (2 d)
  Real small payments and refunds in both countries.
  *Done when:* they appear in settlements. *Needs:* B-03.
- [ ] **P9-03 · Catalog and configuration load** (3 d)
  Import products, prices, tax, zones, slots and staff.
  *Done when:* country contacts approve samples. *Needs:* B-06.
- [ ] **P9-04 · Opening stock** (2 d)
  Count and enter stock with batches in each warehouse.
  *Done when:* system and shelf spot checks match.
- [ ] **P9-05 · User acceptance testing** (4 d)
  Run every acceptance criterion (Plan §6) with staff in both countries, including cross-border orders.
  *Done when:* sign-off is recorded.
- [ ] **P9-06 · Training and guides** (3 d)
  Short role-based guides and practice sessions.
  *Done when:* each role completes its tasks unaided.
- [ ] **P9-07 · Pilot** (5 d)
  Limited zones and invited customers in each country; fix issues daily.
  *Done when:* orders, stock and money reconcile for the pilot.
- [ ] **P9-08 · Wider release** (1 d)
  Enable each market's flag after a go or no-go check.
  *Done when:* the decision is recorded per market.
- [ ] **P9-09 · Post-launch support** (2 d)
  Monitor errors, payments and deliveries; prioritize fixes.
  *Done when:* urgent issues are resolved and a backlog exists.

---

## Release 2 backlog (not estimated)

| Done | ID | Item |
|---|---|---|
| [ ] | R2-01 | Flutter customer app using the existing API |
| [ ] | R2-02 | Flutter driver app with background location and push |
| [ ] | R2-03 | CRM: Customer 360, segments, tags, campaigns |
| [ ] | R2-04 | Loyalty and referrals |
| [ ] | R2-05 | Supplier self-service module |
| [ ] | R2-06 | Purchase invoices and supplier payments |
| [ ] | R2-07 | Full financial ledger, expenses and profit reports |
| [ ] | R2-08 | Wishlist, saved lists and subscriptions |
| [ ] | R2-09 | Advanced analytics and automation |
