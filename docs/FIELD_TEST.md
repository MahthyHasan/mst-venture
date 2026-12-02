# Field test: driver app on real phones (P7-12)

This is the plan and the problem log for testing deliveries on real phones with poor connectivity. It needs a named operations contact in each country (B-08) and at least one driver, a warehouse person and a manager per country (B-09). **Nothing here has been done yet**: the automatic tests and the browser test cover the rules and the offline queue, but they cannot tell us how the app behaves on a real handset, a real network or a real road.

## Before you start

- A staging address with HTTPS (a phone installs the app and allows location only on HTTPS), real driver accounts, and the demonstration data replaced by a small real catalogue.
- Phones: at least one Android phone with Chrome and one iPhone with Safari (iOS 16.4 or later, needed for alerts on the home screen app). Note the model and version of each.
- Alerts: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on the server and worker (see `.env.example`). Without them alerts go by SMS, which needs an SMS provider (P5-15, B-04).
- A manager at the desk with *Dispatch* open, and a warehouse person with *Fulfilment* open.

## What to try

Do each on each phone, once with good signal and once with poor signal (switch to airplane mode for a minute in the middle, then back). Write down anything that surprised you, even if it "worked".

| # | Try | Pass when |
|---|---|---|
| 1 | Open the driver address on the phone, sign in, add it to the home screen (Android: *Install app*; iPhone: *Share*, *Add to Home Screen*) | It opens like an app, with its icon, full screen |
| 2 | Start a planned shift; take a break and come back | The manager sees the change within about 10 seconds; on a break the driver cannot be given a job |
| 3 | The manager gives a job | The phone is alerted (web push, or SMS if not subscribed) within a minute, with the app closed |
| 4 | Accept, collect the parcel, start the delivery | Each step shows at once, even offline, and reaches the manager once back online |
| 5 | Agree to share location; drive or walk a short route | The manager sees the position update; the recipient link shows the distance and when it was last updated; sharing stops when the delivery is done |
| 6 | Airplane mode, then deliver: enter the code, take a photo, collect cash | The app says it is waiting to send; after reconnecting the order is delivered exactly once, the photo is attached and the cash is recorded once |
| 7 | Tap *Complete* twice quickly, or reconnect while the app is sending | No duplicate delivery, payment or cash record |
| 8 | Recipient without the code: ask for a fallback, the manager allows it, photo at the door | Delivery completes only after the manager's answer |
| 9 | Failed delivery (no one home): report it; the manager tries again for another slot, or brings the parcel back | The order and slot change as the manager chose; a returned parcel is checked into stock by the warehouse |
| 10 | End of day: hand the cash to the warehouse | The warehouse count matches, or the difference is flagged with a note |
| 11 | Sign out and sign in on a second phone | The first phone is not a risk: the driver sees only their own jobs |
| 12 | Low battery mode, screen off for 10 minutes mid-delivery | Note what happens to the position and the queue (a web page cannot track in the background; this is expected and known) |

## Known limits to expect

- Location is shared only while the app is open on the screen (a web page cannot track in the background). A native driver app is planned for a later release (R2-02).
- iPhone alerts need the app on the home screen and iOS 16.4 or later.
- The recipient's map is a link to a map site, not a map inside the page, until a maps provider is chosen (P2-02).
- Web push has been tested only against its own decryption: this field test is its first real check.

## Problem log

Severity: **blocking** (a delivery cannot be finished or money would be wrong), **high** (a workaround exists but is hard), **normal**, **low**. A blocking problem is fixed or scheduled before release; say which, and when.

| # | Date | Phone and version | Network | Step | What happened | Severity | Fixed or scheduled |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

## Sign-off

| Country | Operations contact | Date | Blocking problems open |
|---|---|---|---|
| Sri Lanka | | | |
| Qatar | | | |
