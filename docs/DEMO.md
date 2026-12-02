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
| lk.warehouse@demo.test | Warehouse staff in Sri Lanka |
| lk.driver@demo.test | Driver in Sri Lanka |
| qa.driver@demo.test | Driver in Qatar (has a shift planned for now: start it in the app) |
| lk.driver2@demo.test | Driver in Sri Lanka who is off duty (cannot be given jobs) |

## Five-minute script

1. **Website, as a visitor.** The home page has the hero banners and categories. Open *Shop* (or *Popular Right Now*): it asks where the delivery goes. Choose *Sri Lanka*, then the area *Colombo*. Products show in LKR, with filters (category, price, in stock), sorting, grid or list view and pages. Use *Deliver to* in the header to switch to *Qatar*: different products (dates, laban) and QAR prices. Each country has its own cart, wishlist and compare list.
2. **Order for Sri Lanka.** Open a product page, add Samba rice, add Eggs from the shop, then open the *Cart* page, accept the terms and continue to checkout. Sign in as *Demo buyer* on the page, enter the recipient (a family member in Sri Lanka), tick *Save this address*, choose *Cash on delivery* and place the order. The confirmation page shows the 6-digit delivery code; *My account > Orders* shows the progress tracker, with *Order again*.
3. **Portal, as Sri Lanka operations.** The *Overview* shows the order needing attention. In *Orders*, click *Start picking*, *Mark as packed*, *Ready for dispatch*, then choose the driver under *Dispatch*. Click an order to see its full detail.
4. **Stock protection.** On the website, add the Coconut (3 left) to the cart. In the portal, open *Prices and stock*: stock held for orders is shown, and prices and availability can be changed.
5. **Country isolation.** Sign out and sign in as *Qatar operations*: the Sri Lankan order is not visible.
6. **Driver, at phone size.** Sign in as *Driver, Sri Lanka*. Start the delivery, enter the buyer's code and the cash received, and complete it. A wrong code or wrong amount is refused.
7. **Website.** *My account > Orders* now lists the order under *Delivered*, and the order page shows *paid* with the full history.
8. **The rest of the website.** Saved addresses (*My account > Addresses*), *Forgot your password?* (a 6-digit code; in this demonstration it is shown on the page because no message is sent), the contact form (messages are kept for the group admin), About, FAQ, Blog and the policy pages. The policy and terms pages are **drafts for a lawyer to review**.

## Team, setup and two-step sign-in (portal)

- **Team:** as *Group admin* (or a country admin), open *Team*. Invite someone with a role and country. In this demonstration no email is sent: the link appears on screen. Open it in a private window, choose a password and sign in. Use *Change access* and *Suspend* on a member: a suspended person is signed out at once.
- **Setup:** *Setup* lists the organization, markets, branches and warehouses. The group admin can rename the organization and close or open a market (a closed market shows no products). Country admins add branches and warehouses in their own country.
- **Messages:** contact-form messages, for the group admin.
- **Two-step sign-in:** *Security* shows the state. To see the enforced version, start the system with `ADMIN_MFA_REQUIRED=true pnpm dev`: admins are asked to set it up with an authenticator app on first sign-in, then to enter a code each time.
- **Website:** *My account > My account* shows whether the email and phone are verified, with a *Verify* button (the code appears on screen in this demonstration).

## Catalog, delivery zones and addresses

- **Categories, brands and tax (portal, group admin):** *Catalog* manages categories and brands (English and Arabic names) and the tax of each category per country. Until a rate is set, nothing is taxed. Set 5% added on top for Qatar and add Fresh milk to a cart on the website to see a *Tax* line.
- **Import:** *Catalog > Import*. Choose `docs/samples/products-qatar.csv` or `docs/samples/products-sri-lanka.csv`, press *Preview*, then *Import*. Importing the same file again changes nothing.
- **Product details:** *Products > Edit details* sets brand, description, Arabic description, variants and flags; *Prices* beside each country shows the price history.
- **Translations:** *Catalog > Translations* lists texts that have no Arabic version yet.
- **Zones:** *Setup > Delivery zones* shows the zones (a box around Colombo and around Doha). Edit the fee or the slots, or add a zone by typing the corners of its outline.
- **Addresses on the website:** *My account > Addresses > Add an address*. Sri Lanka takes a postal code; Qatar takes zone, street, building and unit. Search for a town (try *Lusail* or *Kandy*) to set the location. At checkout the same search sets the location; inside a zone the zone's delivery fee applies.

## Inventory and purchasing (portal)

Sign in as *Warehouse, Sri Lanka* or as the group admin and open *Inventory*.

- **Stock:** one row per warehouse, product and batch, with expiry and the amount held for orders. Admins can press *Check the books*.
- **Corrections:** ask to remove 3 damaged units; stock stays the same until the admin approves it (the person who asked cannot approve it).
- **Transfers:** needs two warehouses in a country (add one under *Setup*). Send stock, see it leave the first warehouse, then *Receive* it.
- **Purchasing (admin):** add a supplier, create a purchase order, sign in as a second admin to approve it, then as warehouse staff choose *Receive goods*, give a batch and an expiry day, and see the stock arrive. Rejected units never enter stock.
- **Alerts:** products at or below their level, and batches expiring within 7 days. The worker must be running.
- **Background work (admin):** events that failed repeatedly, each with *Try again*.

## Storefront: codes, saved carts, language

- **Discount code:** add something worth over Rs 1,500 (one Samba rice) to a Sri Lanka cart, type `WELCOME10` in the cart or at checkout: 10% off, up to Rs 1,000. In Qatar the same code is QAR 10 off orders over QAR 50. A wrong, expired or used-up code says why. Admins add and pause codes under *Discount codes* in the portal.
- **Saved cart:** sign in as *Demo buyer* with something in the cart: it is saved on the server and returns on another device or after clearing the browser. Signing out clears the cart on that device.
- **Language:** the *العربية* button in the header switches the shell, cart and destination picker to Arabic and mirrors the layout; the page stays open. The Arabic wording is a draft for a native speaker to review. Other page texts are still English.
- **Category pages:** header menu *Explore All Categories* opens `/category/Dairy` and so on; every filter is kept in the address.
- **Consent:** the first visit asks about counting page views. Nothing is sent unless *Allow* is pressed.
- **Browser test:** with the system running, `pnpm test:browser` clicks through both markets at desktop and phone size.

## Paying, refunds and the portal's Payments page

- **Cash on delivery** works as before. **Card** goes to a stand-in for a bank's page (*Test payment page*): *Pay successfully* confirms the order, *Make the payment fail* leaves it waiting, with *Try again*. The order page only ever shows what the server knows; coming back from the payment page confirms nothing by itself.
- **Bank transfer:** the order shows the (example) bank details and a reference. Upload any photo as the receipt: the order stays *waiting*. In the portal, *Payments > Bank transfers* shows the receipt; *Money received* confirms the order (the same person cannot be the only check: use a second admin for refunds, below).
- **Time limit:** an unpaid card order is cancelled after 30 minutes and a bank transfer after 48 hours; stock and the delivery slot are released.
- **Delivery time:** at checkout, find a location (try *Colombo*) to choose a delivery slot; a full slot cannot be chosen.
- **Refunds:** on a paid order in the portal, *Refund…* asks for a full or partial refund. Another admin (for example the group admin) approves it under *Payments > Refunds*. A buyer who cancels a paid order is refunded in full at once.
- **Daily check:** *Payments > Daily check* compares the (stand-in) provider's records with ours.
- **Payment settings:** *Setup > Payment settings* (group admin) switches cash on delivery, sets the largest cash order and the bank details.
- **Messages:** the worker writes a line for each message it would send (masked address and subject only); nothing is really sent yet.

## Picking, replacements and packing (portal)

Sign in as *Warehouse, Sri Lanka* and open *Fulfilment*.

- **Queue:** paid orders, earliest delivery time first. *Take this order* gives it to you alone; if someone else already took it you are told. Managers (*Group admin*, *Sri Lanka operations*) can give an order to someone.
- **Picking:** each item shows the batch to take it from (earliest expiry first). Type or scan a SKU or barcode in the box (for example `RICE-5KG`) and press *Pick*; an item that is not on the order is refused. *+1* and *All* pick by hand.
- **Cannot find it:** report how many were found and why. The missing units come out of stock as a recorded loss. Then *Offer a replacement*: choose a product; the buyer sees the offer under *My orders* (website) and has 30 minutes to accept or decline. Accepting sets the replacement aside and you scan it; declining or waiting leaves the item out and the money is returned.
- **Bananas** are sold by weight: pick them, then type what they weigh on the scale (for example 940 g for a 1 kg unit). Cash on delivery is charged for the weight; a card payment is refunded if lighter and never charged more.
- **Pack the order:** possible only when every item is settled. Enter the number of parcels and print the labels. The order then goes *Ready for dispatch* from *Orders*; its total is what is in the parcel, and the driver collects that amount.

## Dispatch and delivery (portal and driver app)

1. As *Warehouse, Sri Lanka* take, pick and pack an order (above). As *Sri Lanka operations*, open *Orders* and send it on (*Ready for dispatch*).
2. Still as *Sri Lanka operations* open *Dispatch*. *Waiting for a driver* lists it. Choose **Kasun**: the driver who is off duty (**Dilani**) is listed but cannot be chosen, and says why. *Drivers and shifts* is where drivers get a phone number and vehicle and shifts are planned or ended.
3. Open the driver app (http://localhost:3002, best at phone size) and sign in as *Driver, Sri Lanka*. The *Jobs* tab shows the job: **Accept job**, **Collect parcel**, **Start delivery**. In *Me* the driver can start or end a shift, take a break (nobody can then be given a job) and agree to share location.
4. To finish, the delivery code is on the buyer's *My orders* page (as *Buyer*). Enter it in the app, add a photo if you like, and **Complete delivery**. With cash on delivery the amount must equal the total. Try it with the network switched off (browser developer tools, *Offline*): the app says it has something to send, and sends it once when the network returns.
5. As *Buyer*, *My orders > Follow this delivery > Get a link* gives a link anyone can open without signing in. It shows the stage, the driver's first name and distance, and nothing about the buyer's account or payment.
6. **Could not deliver?** in the app reports a reason. In *Dispatch > Board > Failed* choose *Try again* (a new slot) or *Bring parcel back*; the warehouse then checks the parcel in under *Fulfilment > Returned parcels*.
7. **Cash:** *Cash > Hand over cash* in the app, then as *Warehouse, Sri Lanka* open *Cash* and record the amount counted. A match is reconciled; a difference is flagged.

## What is real and what is a stand-in

| Area | In this demonstration |
|---|---|
| Pricing, stock, order rules, country limits | Real, enforced by the server and covered by 142 integration tests |
| Overselling | Prevented: simultaneous orders for the last unit produce exactly the available number of orders |
| Card payment | **Stand-in.** The stand-in provider page and "Test card" charge nothing. Both are refused when `NODE_ENV=production`; a real provider per country is still to be added (P5-07, P5-08) |
| Cash on delivery | Real flow: the driver must collect the exact total |
| Notifications (SMS, email, push) | Messages are written to the log, not sent (P5-15). Driver alerts by web push need `VAPID_*` keys and a real phone; the SMS fallback is only logged |
| Delivery areas and fees | Named areas with a fixed fee, not map zones |
| Delivery slots, tax, coupons | Not built |
| Maps and live location | The driver app opens the phone's maps app; the driver's position is shared only while delivering and the recipient sees a distance and a link to a map site, not a map picture (P2-02) |
| Languages | Interface in English; product names also show in Arabic |
| Product pictures | Staff add products and upload real photos in the portal (*Products*). Products without a photo show an illustrated tile. Photos are not resized yet |
| Sign-in storage | Browser storage. Production should use secure cookies |

## Look and feel

The storefront follows a grocery template style (teal and lime). See [DESIGN.md](DESIGN.md) for the palette, where each part lives, and the note on template images.

## Also in the portal

- **Products:** add a product with its price and opening stock per country, upload or replace its photo, and (group admin) edit shared details.
- **Activity:** who did what, with values before and after. Country admins see only their own country.
- Repeated wrong passwords are blocked (8 per account per 15 minutes).

## Not yet safe for real customers

- Phone and email are not verified. Password reset works, but no message is sent: the code is shown on the page in development and the API refuses the request in production until an email or SMS provider is connected (P1-03).
- Not deployed: it runs only on this computer (P0-10).
