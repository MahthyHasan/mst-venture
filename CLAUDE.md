# MST Venture: rules for AI coding tools

Grocery commerce and delivery for Sri Lanka (LK) and Qatar (QA). One developer works with AI tools.
Read [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for design and [TASKS.md](TASKS.md) for the work list.

## Layout

| Path | Contents |
|---|---|
| `apps/web`, `apps/portal`, `apps/driver` | Next.js frontends (ports 3000, 3001, 3002) |
| `apps/api` | NestJS REST API, port 4000, routes under `/api/v1` |
| `apps/worker` | NestJS jobs and schedules, no HTTP server |
| `packages/config` | Shared TypeScript and lint settings, environment validation |
| `packages/db` | Schemas, migrations, seed data |
| `packages/contracts` | API schemas, route list, OpenAPI document, typed client |
| `packages/ui` | Design tokens and shared React components |
| `packages/domain` | Business rules, shared by API and worker |
| `infra` | Local services (Docker Compose) |

## Commands (from the root)

```bash
pnpm infra:up          # MongoDB, Redis, storage
pnpm db:reset          # erase, migrate and seed the local database
pnpm db:demo           # erase and load demonstration data and accounts
pnpm dev
pnpm build && pnpm typecheck && pnpm lint && pnpm test
pnpm test:integration  # needs pnpm infra:up
pnpm format
```

Use `pnpm`, not `node` or `npm`: the project pins its own Node version.

## Architecture rules

1. Modular monolith. No microservices.
2. Business logic belongs in `packages/domain` and is shared by API and worker. Services are plain classes; NestJS modules in the apps construct them.
3. Clients never calculate authoritative price, tax, delivery fee or stock.
4. A module uses another module only through its exported services, never its collections.
5. Redis is never the only record of work. Write critical events to `outboxEvents` in the same transaction as the change.
6. The API stays versioned, documented and token-based so mobile apps can use it later.

## Business rules

- The **delivery destination** selects the market. Never use IP address, phone prefix or registration country.
- Money: integer minor units with a currency, e.g. `{ amount: 45000, currency: 'LKR' }`. Never floating point. Never add LKR to QAR.
- Quantity: integers in a base unit (piece, gram, millilitre).
- Time: store UTC; use the market time zone for slots, cut-offs and reports.
- Orders keep snapshots of price, tax and address. Later edits never change them.
- Stock and money history is append-only.
- Order, payment and refund status are separate fields with validated transitions.
- Never confirm payment from a browser redirect; use verified provider events.

## Security rules

- Every sensitive request checks, in order: authenticated, permission, country/branch/warehouse scope, record ownership, current state.
- Operational records carry `organizationId` and `countryCode` (`tenantFields`). Queries must be scoped: staff-facing reads and writes on those collections go through `ScopedRepository` with a scope from `scopeFor(principal, permission)`, never a hand-built filter.
- Deny by default. Hiding a button is not authorization.
- Every API route requires sign-in unless it is marked `@Public()` and declared `access: 'public'` in `apiRoutes`.
- Business rules refuse requests with `DomainError`.
- Never log secrets, tokens, request headers or personal data. Never commit `.env`.
- Sensitive public routes carry `@RateLimit`. Every staff action that changes data records an audit entry in the same transaction (`AuditService.record`).
- Uploaded files are judged by their bytes, never by name or claimed type.
- Group and country admins use two-step sign-in (`ADMIN_MFA_REQUIRED`, on in production). A new staff route is added to the tables in `apps/api/test/isolation.int-spec.ts`.

## Database rules

- Change collections and indexes only through a new migration in `packages/db/migrations`. Never edit one that has been shared.
- Schemas use `baseSchemaOptions`; unknown fields are rejected.
- Multi-document business changes use transactions and conditional updates.
- Release expiring reservations with a job, never a TTL index.

## Code rules

- Packages and NestJS apps are ES modules: relative imports end in `.js`; `__dirname` does not exist.
- Validate input with Zod: `@Body({ schema })`. Environment variables are declared in `packages/config/src/schemas.ts` and `.env.example`.
- Every public route is listed in `apiRoutes` in `packages/contracts`; controllers return the contract types, and web apps call the API only through its client.
- Shared components use start and end classes (`ms-`, `pe-`, `text-start`), never left or right, so Arabic layouts mirror.
- Errors use the shared shape from `ApiErrorFilter`; do not leak internal details.
- Shared dependency versions live in the `catalog` of `pnpm-workspace.yaml`.

## Testing

- Test behaviour with Vitest. `*.spec.ts` needs no services; `*.int-spec.ts` needs them.
- Money, stock, payment and permission changes require tests, including failure and concurrency cases.
- The developer reviews every authentication, authorization and payment change line by line.

## Done means

Tests, lint and type checks pass; migrations and API documentation are updated; validation, permission and scope tests exist; screens have loading, empty and error states; sensitive actions are audited; the task is ticked in `TASKS.md`.
