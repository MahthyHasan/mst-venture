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

## Stock and background work

- Stock lives in batches per warehouse. Every change writes a movement; nothing is edited or deleted. *Inventory > Stock > Check the books* (admins) confirms batches, movements and market totals agree. Tell the developer about any difference before changing stock by hand.
- Corrections and purchase orders need approval by a second person. Goods received count only when accepted.
- Orders are filled from one warehouse (the delivery zone's, else the country's first enabled one). Market totals shown in the shop add all warehouses, so with several warehouses an order can be refused although the total looks sufficient.
- The worker (`pnpm dev` starts it, or `pnpm --filter @mst/worker start`) must run for reservations to expire, expired stock to be written off, alerts to open and follow-up events to be handled. Every minute: events waiting in the outbox and holds that ran out. Every five minutes: expired stock and stock alerts. A job that is still running is not started again.
- The outbox is in MongoDB, not Redis. An event is retried with growing delays (30 s, 1 min, 2 min ... up to 1 h) and after 6 attempts becomes *failed*; admins see these in *Inventory > Background work* and can try them again. A worker that stops mid-event loses its 60 s claim and another run takes the event over. Handlers must therefore be safe to run twice.
- Customer messages (email, SMS) are not sent yet (P5-15); events are recorded as handled.

## Discount codes, carts and analytics

- A discount code works in one country and is worked out by the server; the browser only shows the answer. Limits are enforced when the order is placed, so simultaneous orders cannot exceed them. Cancelling an order gives its use back. Pausing a code stops new use at once; past orders keep the discount they had.
- Signed-in customers' carts are stored per country in `carts`; they hold product and quantity only, never prices.
- `NEXT_PUBLIC_SITE_URL` must be the public address of the website (sitemap and page previews). `NEXT_PUBLIC_ANALYTICS_URL` is optional: with it, shopping events are sent there after a visitor agrees. Events hold product, order number and amounts only. Review the wording of the consent banner and the privacy policy with a lawyer before launch.

## Payments

- **Ways to pay** are decided by the server for each market and total: cash on delivery (can be switched off or capped under *Setup > Payment settings*), card (only where a provider is set up) and bank transfer (needs bank details). The browser never decides that an order is paid.
- **Card providers:** `PAYMENT_PROVIDER_LK` and `PAYMENT_PROVIDER_QA` are `mock` (development; the default outside production) or `none`. Production refuses `mock`, and without a real provider cards are not offered. `PAYMENT_WEBHOOK_SECRET` signs the stand-in's reports. A real provider's address for reports is `POST /api/v1/payments/webhooks/{provider}`; the API must keep the raw body (it does).
- **Confirmation:** only a signed report whose amount and currency match, or staff verifying a bank transfer, confirms a payment. A report that does not match is kept and the payment is flagged *Does not match* under *Payments > Bank transfers > Show every payment*; look into it before doing anything.
- **Worker jobs (every minute):** cancel unpaid orders past their limit (after asking the provider), send approved refunds that failed earlier. **Hourly:** the daily comparison with each provider (one report per country and day). The worker must be running.
- **Refunds** need a second person's approval and can never exceed what was paid. A refund by bank transfer or cash is approved after the money has been sent back.
- **Bank-transfer receipts** are private: they are shown to staff with access to payments only, never as public files.
- **Messages** are written by the worker from the outbox with retries. Until an email and SMS provider is configured they are only logged (masked recipient and subject). Arabic wording is a draft for a native speaker to review.

## Fulfilment

- A paid order waits in the queue until someone takes it (one person only). A manager can give it to someone else. Orders are packed only from the pick list, once every item is picked, reported short, or settled with the buyer.
- **Short items** leave the reserved stock as a recorded loss (movement kind *adjustment*, with the reason). If the goods turn up, correct stock through *Inventory > Corrections*, which needs a second person's approval.
- **Replacements:** the buyer has 30 minutes. The worker (every minute) treats unanswered offers as declined. A replacement is charged at its price or the original's, whichever is lower.
- **Packing changes the order:** its lines and total become what is in the parcel (the original total is kept), a discount code is recalculated, and money already paid beyond the new total is refunded: at once for card, and as a refund waiting for approval in *Payments > Refunds* for a bank transfer. Cash on delivery simply collects the new total.
- **Weighed goods** are charged for the weight measured. A payment already made online is never charged more (that needs provider support, a decision still to be made); cash on delivery follows the scale.
- Barcodes are set per product by the group admin; scanners that type into the scan box work, and typing a SKU always works.

## Delivery

- **Drivers** are people with the *Driver* role (invited in *Team*). A manager then adds their phone and vehicle (*Dispatch > Drivers*) and plans their shifts. A driver can be given a job only when they have driver details, are *available* (not on a break), are *on a shift that has been started*, and their vehicle is not in maintenance. A driver starts a planned shift from 30 minutes before it begins; a manager can end a running shift.
- **Dispatch** (*Dispatch > Board*): a job goes to a driver of the order's own country, and can be moved or taken back until the driver starts. The driver accepts, collects the parcel, then starts the delivery; each step is recorded and audited. The driver's phone is alerted when a job is given (see *Alerts* below).
- **Proof:** the recipient's six-digit code. A wrong code is counted; five wrong codes block the order until a manager helps. If the recipient cannot give the code, the driver asks for a **fallback**; a manager allows or declines it (*Dispatch > Board*). With a fallback the driver must also take a photo at the door. A photo can be taken with the code too. Photos are visible only to staff who dispatch, and are judged by their bytes.
- **Offline:** the driver app keeps what the driver does (steps, proof, cash, location) on the phone and sends it when the connection returns. Each action has its own ID, so sending it again does nothing again. An action the server refuses is shown to the driver with the reason; it is never dropped silently.
- **Location** is shared only after the driver agrees, only while a delivery is on the road, and stops when it is delivered or fails. Points are deleted after `LOCATION_RETENTION_DAYS` (default 7, checked hourly by the worker). The recipient link shows the driver's distance, not the destination.
- **Recipient link** (*My orders > Follow this delivery*, and in the message that an order is on its way): signed with `TRACKING_SECRET`, valid for 24 hours, shows the stage, the driver's first name and the last known distance, and never the buyer's account, payment, address or delivery code. Change `TRACKING_SECRET` in production (the default is refused); changing it invalidates links already sent.
- **Failed delivery:** the driver reports a reason. A manager then either *tries again* (a new slot is booked, the old place is freed, the job returns to dispatch) or, after three failures or at any time, *brings the parcel back*. A returned parcel is checked in by the warehouse (*Fulfilment > Returns*): units that can be sold go back on the shelf, the rest are written off as a recorded loss with a reason. Money already paid is asked back as a refund that a person approves (*Payments > Refunds*); cash orders need no refund.
- **Cash:** cash collected is recorded on the order and stays with the driver until they hand it over (*Cash* tab in the app). The warehouse counts it (*Dispatch > Cash*). If the count and the record match it is reconciled; if not (or the driver reports a difference), it is flagged with a note. Cash with a driver for more than a day is shown as overdue. Every cash order is either with a driver, in a handover, reconciled or flagged.
- **Alerts:** new jobs are announced to the driver's phone by web push when the phone is subscribed and the server has `VAPID_*` keys (see `.env.example`), otherwise by SMS to the number in the driver's details (SMS is still only logged until a provider exists, P5-15). Web push is built on Node's own cryptography and has been tested against its own decryption only; try it on real phones before relying on it (P7-12).

## Local services

```bash
pnpm infra:up      # database, Redis, photo storage (Docker Desktop must be running)
pnpm infra:down    # stop them, keeping the data
```
