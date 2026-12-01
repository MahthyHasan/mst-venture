# MST Venture

Multi-country grocery commerce and delivery platform for Sri Lanka and Qatar.

- [Implementation plan](IMPLEMENTATION_PLAN.md)
- [Task list](TASKS.md)

## Requirements

Node 22.13 or later, pnpm 10, Git, Docker Desktop.

pnpm scripts run on the Node version pinned in `pnpm-workspace.yaml` (pnpm downloads it once). NestJS 12 tooling needs that newer version, so use `pnpm` commands instead of calling `node` or `nest` directly.

## First-time setup

```bash
pnpm install
cp .env.example .env
pnpm infra:up      # MongoDB, Redis and local file storage in Docker
pnpm db:reset      # creates the database with both markets
pnpm dev
```

| Local service | Address |
|---|---|
| MongoDB | localhost:27027 |
| Redis | localhost:6390 |
| File storage (S3 mock) | http://localhost:9190 |
| API health | http://localhost:4000/api/v1/health |
| API description (OpenAPI) | http://localhost:4000/api/v1/openapi.json |
| Design sample (English and Arabic) | http://localhost:3000/design |

## Demonstration

Run `pnpm db:demo` and `pnpm dev`, then follow [docs/DEMO.md](docs/DEMO.md). Credentials needed to go live are listed in [docs/CREDENTIALS.md](docs/CREDENTIALS.md).

## Apps

| App | Folder | Local address |
|---|---|---|
| Customer website | `apps/web` | http://localhost:3000 |
| Management portal | `apps/portal` | http://localhost:3001 |
| Driver web app | `apps/driver` | http://localhost:3002 |
| API | `apps/api` | http://localhost:4000 |
| Worker | `apps/worker` | no web address |

## Commands (run from the root)

```bash
pnpm install
pnpm build
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration   # needs pnpm infra:up
pnpm format
pnpm db:migrate         # apply new migrations
pnpm db:seed
pnpm infra:down         # stop services, keeping data
```

## Signing in (API only so far)

`POST /api/v1/auth/register` and `/auth/login` return a 15-minute access token and a refresh token. Send the access token as `Authorization: Bearer <token>`. A refresh token works once; using an old one signs that session out. The web apps have no sign-in screens yet.

After pulling changes, run `pnpm install` and `pnpm db:migrate`, and compare your `.env` with `.env.example`.

## Branch rules

- `main` is always deployable.
- Work on a branch named after the task, for example `p0-02-scaffold-apps`.
- Start commit messages with the task ID, for example `P0-02: scaffold apps`.
- Merge only when all checks pass.
