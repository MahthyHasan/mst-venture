# Credentials and accounts needed

Everything below is needed to go from the local demonstration to a live service. **Share it all at once.** Never send secrets in chat or email: put them in a password manager or directly in the `.env` file (which Git ignores), or give them to the hosting platform's secret store.

## 1. Accounts and access

| # | Item | What it unlocks | Task |
|---|---|---|---|
| 1 | **GitHub**: repository address, plus permission to push and to set branch rules | Automatic checks before merging, backup of the code | P0-09 |
| 2 | **Cloud hosting**: provider, region and an account I can deploy to | Staging and production environments | P0-10, P9-01 |
| 3 | **Database hosting**: managed MongoDB project and connection string | Real database with backups | P0-10 |
| 4 | **Redis hosting** (managed): connection string | Job queues | P0-10 |
| 5 | **File storage**: bucket name and access keys | Product photos, delivery proof photos | P2-07 |
| 6 | **Domain name** and access to its DNS | Web addresses and HTTPS | P9-01 |
| 7 | **Sentry** project address (DSN) | Error reports | P0-10 |

## 2. Services in each country

| # | Item | Sri Lanka | Qatar | Task |
|---|---|---|---|---|
| 8 | **Payment provider**: sandbox keys, webhook secret, and later live keys | Needed | Needed | P5-07, P5-08 |
| 9 | **SMS provider**: key and registered sender ID | Needed | Needed | P1-03, P5-15 |
| 10 | **Email provider**: API key or SMTP login, and sending domain | Shared | Shared | P1-03, P5-15 |
| 11 | **Maps provider**: API key | Shared | Shared | P2-02 |

Before the payment provider can be chosen, confirm that it accepts foreign cards (buyers in the other country), supports refunds, and says in which currency it pays out.

## 3. Business information (not credentials)

| # | Item | Needed for |
|---|---|---|
| 12 | Real product list: names, SKUs, units, prices per country, photos | Catalog (P9-03) |
| 13 | Delivery areas and fees per country | Delivery setup |
| 14 | Arabic text review, by a native speaker | Qatar launch |
| 15 | Named operations contact in each country | Workflow approval (P0-13), testing |
| 16 | Legal advice on data hosting, tax and invoices for each country | Hosting region and tax rules |
| 17 | An Android phone and an iPhone for testing | Driver app checks (P0-12) |

## 4. Later, for the mobile apps (release 2)

Apple Developer account, Google Play developer account, Firebase project.

## Where each value goes

| Value | Setting in `.env` |
|---|---|
| Database | `MONGODB_URI` |
| Redis | `REDIS_URL` |
| Token signing secret (generate a new one for each environment) | `JWT_SECRET` |
| Web addresses | `API_URL`, `NEXT_PUBLIC_API_URL`, `CORS_ORIGINS` |

Delivery settings: `TRACKING_SECRET` (signs recipient links; at least 16 characters, must be changed for production), `LOCATION_RETENTION_DAYS`, and for alerts to drivers' phones `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address). Make the key pair yourself with the command in `.env.example`; it is not an account with anyone. Keep the private key with the other secrets: changing it makes every driver subscribe again.

Payment settings so far: `PAYMENT_PROVIDER_LK`, `PAYMENT_PROVIDER_QA`, `PAYMENT_WEBHOOK_SECRET` and `WEB_PUBLIC_URL` (see `.env.example`). A real provider's keys and webhook secret are added with its adapter (P5-07, P5-08). SMS, email, maps, storage and Sentry settings will be added to `.env.example` when each integration is built.
