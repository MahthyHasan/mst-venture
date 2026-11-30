# MST Venture

Multi-country grocery commerce and delivery platform for Sri Lanka and Qatar.

- [Implementation plan](IMPLEMENTATION_PLAN.md)
- [Task list](TASKS.md)

## Requirements

Node 22.13 or later, pnpm 10, Git, Docker Desktop.

pnpm scripts run on the Node version pinned in `pnpm-workspace.yaml` (pnpm downloads it once). NestJS 12 tooling needs that newer version, so use `pnpm` commands instead of calling `node` or `nest` directly.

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
```

## Branch rules

- `main` is always deployable.
- Work on a branch named after the task, for example `p0-02-scaffold-apps`.
- Start commit messages with the task ID, for example `P0-02: scaffold apps`.
- Merge only when all checks pass.
