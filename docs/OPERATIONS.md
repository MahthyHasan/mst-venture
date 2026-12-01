# Running the platform

Settings the API reads at startup. Each is checked when the server starts; a missing or wrong value stops it with a message naming the setting (never its value).

| Setting | Purpose | Notes |
|---|---|---|
| `MONGODB_URI` | Database | Must be a replica set (transactions). Use a managed service with backups in production |
| `REDIS_URL` | Job queues and login limits | If Redis is down, limits keep working per server instead of disappearing |
| `JWT_SECRET` | Signs access tokens | At least 32 random characters. A different secret per environment. The development example is refused in production |
| `API_URL`, `NEXT_PUBLIC_API_URL` | Where the web apps find the API | |
| `CORS_ORIGINS` | Web addresses allowed to call the API from a browser | Comma separated |
| `TRUST_PROXY` | Read the caller's address from a load balancer | See below |
| `S3_*` | Photo storage | Amazon S3 in production. Locally, a stand-in runs in Docker |

## TRUST_PROXY

Login limits count attempts per caller address. Behind a load balancer every request seems to come from the balancer, so all customers would share one limit. Set `TRUST_PROXY=true` **only** when the API is reachable solely through a trusted proxy that sets the real address. If it is true without such a proxy, a caller can fake their address and avoid the limits.

## Limits in force

| Route | Limit |
|---|---|
| Sign in | 20 per 15 minutes per address, and 8 per 15 minutes per account |
| Create account | 10 per hour per address, and 5 per hour per email or phone |
| Refresh a session | 60 per 15 minutes per address |
| Everything else | 600 per minute per address |

A blocked call answers `429` with a `Retry-After` header.

## Staff sign-in, invitations and two-step sign-in

- **Two-step sign-in** uses an authenticator app (TOTP). Secrets are stored encrypted with `MFA_ENCRYPTION_KEY` (at least 32 random characters). The default is refused in production. **Changing the key locks out everyone who has set up two-step sign-in**, so keep it with the other secrets and back it up.
- **`ADMIN_MFA_REQUIRED`** decides whether group and country admins must set it up. It defaults to on in production and off elsewhere. When on, an admin who has not set it up can sign in but holds no roles until they do. Run `ADMIN_MFA_REQUIRED=true pnpm dev` to try it locally.
- **Lost phone:** each person gets 8 single-use recovery codes when they turn it on. If those are lost too, a group admin can suspend and re-invite the person. There is no way to switch someone else's two-step sign-in off.
- **Invitations** are one-time links valid for 7 days. Until an email provider is connected, production refuses to send invitations (and password reset and verification codes); local development shows the link or code on screen.
- **Suspending** a person signs them out on every device at once and refuses sign-in until they are reactivated.

## Photos

Staff upload JPEG, PNG or WebP files up to 3 MB. The file's own bytes decide whether it is accepted, never its name or the type the browser claims; SVG and everything else is refused. Each upload gets a new random name and is served with a one-year cache. Photos are not resized yet, so ask staff to upload web-sized images (about 1000 px wide).

## Activity log

Every staff action that changes orders, stock, prices or products, and every sign-in, is recorded with who did it and the values before and after. Entries cannot be edited through the application. In production, also give the application's database user no permission to update or delete the `auditLogs` collection.

## Local services

```bash
pnpm infra:up      # database, Redis, photo storage (Docker Desktop must be running)
pnpm infra:down    # stop them, keeping the data
```
