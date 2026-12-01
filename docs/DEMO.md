# MVP demonstration guide

A local demonstration of destination-based shopping: a buyer chooses where the delivery goes, the matching country sells and fulfils it, and a local driver delivers it.

## Start it

```bash
pnpm infra:up      # database, Redis, file storage (Docker Desktop must be running)
pnpm db:demo       # erases the local database and loads demo data
pnpm dev           # starts all apps
```

`pnpm db:demo` refuses to run unless the database is on this computer, is named `mstventure...`, and `NODE_ENV` is not production.

| Open | Address | Who uses it |
|---|---|---|
| Customer website | http://localhost:3000 | Buyers |
| Management portal | http://localhost:3001 | Staff in each country |
| Driver web app | http://localhost:3002 | Drivers (best shown at phone size) |

## Demo accounts

Each sign-in page has buttons for these. Password for all: `demo-password-123`.

| Account | Role |
|---|---|
| buyer@demo.test | Customer |
| admin@demo.test | Group admin: both countries |
| lk.ops@demo.test | Sri Lanka operations only |
| qa.ops@demo.test | Qatar operations only |
| lk.driver@demo.test | Driver in Sri Lanka |
| qa.driver@demo.test | Driver in Qatar |

## Five-minute script

1. **Website, as a visitor.** The welcome page asks where the delivery goes. Choose *Sri Lanka*, then the area *Colombo*. Products show in LKR. Use *Deliver to* in the header to switch to *Qatar*: different products (dates, laban) and QAR prices. Each country has its own cart.
2. **Order for Sri Lanka.** Add Samba rice and Eggs, open the cart, go to checkout, enter the recipient (a family member in Sri Lanka), choose *Cash on delivery*, sign in as *Demo buyer* when asked and place the order. *My orders* shows the progress tracker and the 6-digit delivery code.
3. **Portal, as Sri Lanka operations.** The *Overview* shows the order needing attention. In *Orders*, click *Start picking*, *Mark as packed*, *Ready for dispatch*, then choose the driver under *Dispatch*. Click an order to see its full detail.
4. **Stock protection.** On the website, add the Coconut (3 left) to the cart. In the portal, open *Prices and stock*: stock held for orders is shown, and prices and availability can be changed.
5. **Country isolation.** Sign out and sign in as *Qatar operations*: the Sri Lankan order is not visible.
6. **Driver, at phone size.** Sign in as *Driver, Sri Lanka*. Start the delivery, enter the buyer's code and the cash received, and complete it. A wrong code or wrong amount is refused.
7. **Website.** *My orders* now shows *Delivered* and *paid*, with the full history.

## What is real and what is a stand-in

| Area | In this demonstration |
|---|---|
| Pricing, stock, order rules, country limits | Real, enforced by the server and covered by 81 integration tests |
| Overselling | Prevented: simultaneous orders for the last unit produce exactly the available number of orders |
| Card payment | **Stand-in.** "Test card" marks the order paid and charges nothing. It is refused when `NODE_ENV=production` |
| Cash on delivery | Real flow: the driver must collect the exact total |
| Notifications (SMS, email, push) | Not built. Order status refreshes every few seconds instead |
| Delivery areas and fees | Named areas with a fixed fee, not map zones |
| Delivery slots, tax, coupons | Not built |
| Maps and live location | Not built. The driver app opens the phone's maps app |
| Languages | Interface in English; product names also show in Arabic |
| Product pictures | **Illustrated placeholders by category.** Real photos need an upload feature and your photos |
| Sign-in storage | Browser storage. Production should use secure cookies |

## Not yet safe for real customers

- No limit on password attempts (task P1-08).
- Phone and email are not verified, and there is no password reset (P1-03).
- No audit log of staff actions (P1-07).
- Not deployed: it runs only on this computer (P0-10).
