// Browser test: browse to cart in both markets, at desktop and phone size.
//
// Drives a real headless Chrome or Edge over the DevTools protocol, using only
// what Node provides, so it needs no extra packages. Start the system first
// (`pnpm db:demo` then `pnpm dev`, or the built apps) and run:
//
//   node e2e/browse-to-cart.mjs            (WEB_URL and CHROME_PATH can be set)
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const PORT = Number(process.env.CDP_PORT ?? 9444);

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const executable = candidates.find((path) => path && existsSync(path));
if (!executable) {
  console.error('No Chrome or Edge found. Set CHROME_PATH.');
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), 'mst-e2e-'));
const browser = spawn(
  executable,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function target() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (
        await fetch(`http://127.0.0.1:${PORT}/json/list`)
      ).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // The browser is still starting.
    }
    await wait(500);
  }
  throw new Error('The browser did not start.');
}

const socket = new WebSocket(await target());
await new Promise((resolve) => socket.addEventListener('open', resolve));
let counter = 0;
const pending = new Map();
const problems = [];
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) pending.get(message.id)?.(message);
  if (message.method === 'Runtime.exceptionThrown') {
    problems.push(
      message.params.exceptionDetails.exception?.description?.slice(0, 200),
    );
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++counter;
    pending.set(id, (m) =>
      m.error ? reject(new Error(m.error.message)) : resolve(m.result),
    );
    socket.send(JSON.stringify({ id, method, params }));
  });
await send('Runtime.enable');
await send('Page.enable');

const run = async (expression) =>
  (
    await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
  ).result.value;

async function until(expression, label, ms = 45_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await run(expression).catch(() => false)) return;
    await wait(250);
  }
  const page = await run('document.body.innerText').catch(() => '');
  throw new Error(
    `Timed out waiting for: ${label}\n--- page ---\n${String(page).slice(0, 800)}`,
  );
}
const see = (needle, ms) =>
  until(
    `document.body.innerText.includes(${JSON.stringify(needle)})`,
    needle,
    ms,
  );
const notSee = (needle, ms) =>
  until(
    `!document.body.innerText.includes(${JSON.stringify(needle)})`,
    `no ${needle}`,
    ms,
  );

const inScope = (scope) =>
  scope ? `document.querySelector('${scope}')` : 'document';
const finder = (scope, label) =>
  `[...${inScope(scope)}.querySelectorAll('button, a')].find((e) => e.innerText.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(label)}) && !e.disabled)`;
async function press(label, scope) {
  await until(`Boolean(${finder(scope, label)})`, `control "${label}"`);
  await run(`${finder(scope, label)}.click()`);
}
async function setValue(selector, value) {
  await until(
    `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    selector,
  );
  await run(
    `(() => { const e = document.querySelector(${JSON.stringify(selector)}); const proto = e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`,
  );
}
async function open(path) {
  await send('Page.navigate', { url: `${WEB}${path}` });
  await wait(800);
}
async function viewport(width) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height: 900,
    deviceScaleFactor: 1,
    mobile: width < 500,
  });
}

/** Nothing on the page may spill sideways: that is what breaks a phone layout. */
const fitsScreen = () =>
  run('document.documentElement.scrollWidth <= window.innerWidth + 1');

let passed = 0;
const step = (message) => {
  passed += 1;
  console.log(`ok  ${message}`);
};

const MARKETS = [
  {
    code: 'LK',
    area: 'Colombo',
    currency: 'LKR',
    other: 'QA',
    otherArea: 'Doha',
  },
  {
    code: 'QA',
    area: 'Doha',
    currency: 'QAR',
    other: 'LK',
    otherArea: 'Colombo',
  },
];

async function chooseDestination(code, area) {
  await press('Deliver to', 'header');
  await see('Where should we deliver?');
  await press(code, 'dialog[open]');
  await press(area, 'dialog[open]');
  await until(
    `!document.querySelector('dialog[open]')`,
    'the destination panel closes',
  );
}

async function journey(market, width) {
  const label = `${market.code} at ${width}px`;
  await viewport(width);
  await open('/');
  await run('localStorage.clear(); sessionStorage.clear()');
  await open('/shop');
  await see('Choose where to deliver first');
  await press('Choose destination', 'main');
  await see('Where should we deliver?');
  await press(market.code, 'dialog[open]');
  await press(market.area, 'dialog[open]');

  // The catalog and currency follow the destination.
  await until(`document.querySelectorAll('h3 a').length > 0`, 'products');
  await until(
    `document.body.innerText.includes(${JSON.stringify(market.currency)})`,
    `${market.currency} prices`,
  );
  const wrongCurrency = market.currency === 'LKR' ? 'QAR' : 'LKR';
  if (await run(`document.body.innerText.includes('${wrongCurrency}')`)) {
    throw new Error(`${label}: shows ${wrongCurrency} prices`);
  }
  if (!(await fitsScreen()))
    throw new Error(`${label}: the shop is wider than the screen`);
  step(`${label}: shop shows ${market.currency} prices`);

  // The view is kept in the address, so it survives a refresh.
  await setValue('main select', 'price-desc');
  await until(
    `new URLSearchParams(location.search).get('sort') === 'price-desc'`,
    'sort in the address',
  );
  await send('Page.reload');
  await wait(800);
  await until(
    `document.querySelector('main select')?.value === 'price-desc'`,
    'sort after a refresh',
  );
  step(`${label}: the sort order survives a refresh`);

  // A category has its own page.
  const category = await run(
    `(() => { const b = [...document.querySelectorAll('aside button')].find((e) => !e.innerText.startsWith('All')); return b ? b.innerText.split('\\n')[0].trim() : ''; })()`,
  );
  if (width >= 1024 && category) {
    await run(
      `[...document.querySelectorAll('aside button')].find((e) => e.innerText.startsWith(${JSON.stringify(category)})).click()`,
    );
    await until(
      `location.pathname.startsWith('/category/')`,
      'the category page',
    );
    await see(category);
    step(`${label}: category page ${category}`);
    await open('/shop');
  }

  // From a product to the cart.
  await until(`document.querySelectorAll('h3 a').length > 0`, 'products again');
  const name = await run(`document.querySelector('h3 a').innerText.trim()`);
  await run(`document.querySelector('h3 a').click()`);
  await until(`location.pathname.startsWith('/product/')`, 'the product page');
  await see(name);
  await press('Add to Cart', 'main');
  await see('Added.');
  await open('/cart');
  await see('Cart totals');
  await see(name);
  await see(market.currency);
  if (!(await fitsScreen()))
    throw new Error(`${label}: the cart is wider than the screen`);
  step(`${label}: ${name} reaches the cart in ${market.currency}`);

  // Items never cross markets: another destination has its own, empty, cart.
  await chooseDestination(market.other, market.otherArea);
  await see('Your cart is empty');
  await notSee(name);
  step(`${label}: the ${market.other} cart is separate and empty`);

  // The language changes, the page stays.
  const path = await run('location.pathname');
  await press('العربية', 'header');
  await until(
    `document.documentElement.lang === 'ar' && document.documentElement.dir === 'rtl'`,
    'Arabic and right-to-left',
  );
  if ((await run('location.pathname')) !== path)
    throw new Error(`${label}: switching language changed the page`);
  if (!(await fitsScreen()))
    throw new Error(`${label}: Arabic layout is wider than the screen`);
  await press('English', 'header');
  await until(`document.documentElement.dir === 'ltr'`, 'English again');
  step(`${label}: language switch keeps the page and mirrors the layout`);
}

/** A signed-in customer's cart is kept on the server and a code can be applied. */
async function signedIn() {
  const label = 'LK signed in';
  await viewport(1280);
  await open('/');
  await run('localStorage.clear(); sessionStorage.clear()');
  await open('/shop');
  await press('Choose destination', 'main');
  await see('Where should we deliver?');
  await press('LK', 'dialog[open]');
  await press('Colombo', 'dialog[open]');
  await until(`document.querySelectorAll('h3 a').length > 0`, 'products');
  const name = await run(
    `[...document.querySelectorAll('h3 a')].find((a) => a.innerText.includes('Samba rice')).innerText.trim()`,
  );
  await run(
    `[...document.querySelectorAll('h3 a')].find((a) => a.innerText.includes('Samba rice')).click()`,
  );
  await until(`location.pathname.startsWith('/product/')`, 'the product page');
  await press('Add to Cart', 'main');
  await see('Added.');

  // Signing in merges the guest cart into the saved one.
  await run(`document.querySelector('[aria-label="Sign in"]').click()`);
  await press('Demo buyer', 'dialog[open]');
  await until(
    `Boolean(document.querySelector('[aria-label^="Account of"]'))`,
    'signed in',
  );
  await wait(2000);

  // The cart is on the server: it survives losing the browser's copy.
  await run(`localStorage.removeItem('mst-carts')`);
  await open('/cart');
  await see('Cart totals');
  await see(name);
  step(`${label}: the cart is restored from the server`);

  // A discount code is worked out by the server.
  await run(
    `(() => { const e = document.getElementById('coupon-code'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'welcome10'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await press('Apply', 'main');
  await see('applied');
  await see('Discount');
  step(`${label}: a discount code is applied by the server`);

  // Someone else using this device must not inherit the cart.
  await run(`document.querySelector('[aria-label^="Account of"]').click()`);
  await press('Sign out', 'dialog[open]');
  await until(
    `Boolean(document.querySelector('[aria-label="Sign in"]'))`,
    'signed out',
  );
  await open('/cart');
  await see('Your cart is empty');
  step(`${label}: signing out clears the cart on this device`);
}

/** Orders paid by card (through the stand-in provider's page) and by bank transfer. */
async function paying() {
  const label = 'LK paying';
  await viewport(1280);
  await open('/');
  await run('localStorage.clear(); sessionStorage.clear()');
  await open('/shop');
  await press('Choose destination', 'main');
  await see('Where should we deliver?');
  await press('LK', 'dialog[open]');
  await press('Colombo', 'dialog[open]');

  const addRice = async () => {
    await open('/shop');
    await until(`document.querySelectorAll('h3 a').length > 0`, 'products');
    await run(
      `[...document.querySelectorAll('h3 a')].find((a) => a.innerText.includes('Samba rice')).click()`,
    );
    await until(
      `location.pathname.startsWith('/product/')`,
      'the product page',
    );
    await press('Add to Cart', 'main');
    await see('Added.');
  };
  const field = async (text, value) => {
    await until(
      `[...document.querySelectorAll('label')].some((l) => l.innerText.trim().startsWith(${JSON.stringify(text)}))`,
      text,
    );
    await run(
      `(() => { const l = [...document.querySelectorAll('label')].find((e) => e.innerText.trim().startsWith(${JSON.stringify(text)})); const i = document.getElementById(l.htmlFor); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
  };
  const chooseWay = async (title) => {
    await until(
      `[...document.querySelectorAll('input[name=payment]')].length > 1`,
      'payment choices',
    );
    await until(
      `Boolean([...document.querySelectorAll('label')].find((l) => l.innerText.trim().startsWith(${JSON.stringify(title)}) && l.querySelector('input:not([disabled])')))`,
      `${title} is offered`,
    );
    await run(
      `[...document.querySelectorAll('label')].find((l) => l.innerText.trim().startsWith(${JSON.stringify(title)})).querySelector('input').click()`,
    );
  };
  const checkout = async () => {
    await open('/checkout');
    await until(
      `document.body.innerText.includes('Delivery details') || document.body.innerText.includes('Sign in or create')`,
      'checkout',
    );
    if (await run(`document.body.innerText.includes('Sign in or create')`)) {
      await press('Demo buyer');
      await see('Delivery details');
    }
    await field('Recipient name', 'Amma Perera');
    await field('Recipient phone', '+94771234567');
    await field('Street address', '12 Temple Road');
  };

  // Start from an empty saved cart, so each order is one item and stock lasts.
  await call('/cart/LK', {
    method: 'POST',
    token: await login('buyer@demo.test'),
    body: { items: [] },
  });
  // Sign in first, so the cart is kept for the buyer.
  await run(`document.querySelector('[aria-label="Sign in"]').click()`);
  await press('Demo buyer', 'dialog[open]');
  await until(
    `Boolean(document.querySelector('[aria-label^="Account of"]'))`,
    'signed in',
  );

  // Card: the provider's page, then the order reads its state from the server.
  await addRice();
  await checkout();
  await chooseWay('Card');
  await press('Place order and pay');
  await until(
    `location.pathname.startsWith('/pay/mock/')`,
    "the provider's page",
  );
  await see('Pay successfully');
  await press('Pay successfully');
  await until(
    `location.pathname.startsWith('/order-success/')`,
    'back at the shop',
  );
  await see('Thank you, your order is placed');
  step(`${label}: a card payment is confirmed by the server`);

  // Card, failing: the order waits and can be paid again.
  await addRice();
  await checkout();
  await chooseWay('Card');
  await press('Place order and pay');
  await until(
    `location.pathname.startsWith('/pay/mock/')`,
    "the provider's page",
  );
  await press('Make the payment fail');
  await until(
    `location.pathname.startsWith('/order-success/')`,
    'back at the shop',
  );
  await see('waiting for payment');
  await see('The payment did not go through');
  await press('Try again', 'main');
  await until(
    `location.pathname.startsWith('/pay/mock/')`,
    'a new payment page',
  );
  await press('Pay successfully');
  await see('Thank you, your order is placed');
  step(`${label}: a failed card payment can be tried again`);

  // Bank transfer: instructions, and the order waits for staff.
  await addRice();
  await checkout();
  await chooseWay('Bank transfer');
  await press('Place order');
  await until(
    `location.pathname.startsWith('/order-success/')`,
    'the order page',
  );
  await see('Send the bank transfer');
  await see('BT-LK-');
  await see('waiting for payment');
  step(`${label}: a bank transfer shows where to pay and waits for staff`);

  // The buyer cannot confirm it by coming back.
  await send('Page.reload');
  await wait(1000);
  await see('waiting for payment');
  step(`${label}: reloading the page does not confirm a payment`);
}

/** The warehouse takes a paid order, picks it by scanning and by hand, and packs it. */
async function warehouse() {
  const label = 'LK warehouse';
  const portal = process.env.PORTAL_URL ?? 'http://localhost:3001';
  await viewport(1280);
  await send('Page.navigate', { url: portal });
  await wait(1000);
  await run('localStorage.clear(); sessionStorage.clear()');
  await send('Page.navigate', { url: portal });
  await wait(1000);
  await press('Warehouse, Sri Lanka');
  await until(`document.body.innerText.includes('Fulfilment')`, 'the portal');
  await press('Fulfilment', 'nav');
  await see('Take this order');
  await press('Take this order');
  await see('Scan a barcode');

  // A code that is not on the order is refused.
  await setValue('#scan', '0000000');
  await press('Pick', 'form');
  await see('This item is not on the order.');
  await setValue('#scan', '');

  // The item is found by its SKU, as a scanner would type it.
  const sku = await run(
    `document.querySelector('ul li p.text-sm bdi')?.innerText ?? ''`,
  );
  if (!sku) throw new Error('No item to pick on the screen.');
  await setValue('#scan', sku);
  await press('Pick', 'form');
  await until(
    `!document.body.innerText.includes('This item is not on the order.')`,
    'the error clears',
  );
  // Anything still open is picked by hand.
  for (let i = 0; i < 6; i++) {
    const more = await run(
      `Boolean([...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '+1' && !b.disabled))`,
    );
    if (!more) break;
    await press('+1', 'main');
    await wait(400);
  }
  await until(
    `Boolean([...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Pack the order' && !b.disabled))`,
    'packing is possible once every item is picked',
  );
  await press('Pack the order');
  await see('Print the labels');
  await see('Parcel 1 of 1');
  step(`${label}: an order is taken, picked and packed, with a label`);
}

const API = process.env.API_URL ?? 'http://localhost:4000';
async function call(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(json)}`,
    );
  }
  return json;
}
const login = async (email) =>
  (
    await call('/auth/login', {
      method: 'POST',
      body: { identifier: email, password: 'demo-password-123' },
    })
  ).tokens.accessToken;
async function poll(read, label, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    await wait(500);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}
/** Fills a field found by its label text. */
async function setByLabel(label, value) {
  await until(
    `[...document.querySelectorAll('label')].some((l) => l.innerText.includes(${JSON.stringify(label)}) && l.control)`,
    `field "${label}"`,
  );
  await run(
    `(() => { const l = [...document.querySelectorAll('label')].find((l) => l.innerText.includes(${JSON.stringify(label)}) && l.control); const e = l.control; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
}

/**
 * The packed order goes to dispatch, is given to a driver, and is delivered from
 * the driver app on a phone-sized screen, with the connection lost while the
 * driver completes it. The recipient link then shows it delivered.
 */
async function delivery() {
  const label = 'LK delivery';
  const portal = process.env.PORTAL_URL ?? 'http://localhost:3001';
  const driverApp = process.env.DRIVER_URL ?? 'http://localhost:3002';
  const ops = await login('lk.ops@demo.test');
  const packed = (await call('/staff/orders', { token: ops })).orders.find(
    (o) => o.status === 'packed',
  );
  if (!packed) throw new Error('There is no packed order to dispatch.');
  await call(`/staff/orders/${packed.id}/advance`, {
    method: 'POST',
    token: ops,
    body: { to: 'ready_for_dispatch' },
  });

  // Dispatch gives it to the driver who is on a shift.
  await viewport(1280);
  await send('Page.navigate', { url: portal });
  await wait(1000);
  await run('localStorage.clear(); sessionStorage.clear()');
  await send('Page.navigate', { url: portal });
  await wait(1000);
  await press('Sri Lanka operations');
  await until(`document.body.innerText.includes('Dispatch')`, 'the portal');
  await press('Dispatch', 'nav');
  await see('Waiting for a driver');
  await until(
    `[...document.querySelectorAll('select option')].some((o) => o.innerText.startsWith('Kasun') && !o.disabled)`,
    'the driver on a shift can be chosen',
  );
  // The driver who is off duty is listed but cannot be chosen.
  const offDuty = await run(
    `[...document.querySelectorAll('select option')].some((o) => o.innerText.startsWith('Dilani') && o.disabled)`,
  );
  if (!offDuty) throw new Error('A driver who is off duty could be chosen.');
  await run(
    `(() => { const o = [...document.querySelectorAll('select option')].find((o) => o.innerText.startsWith('Kasun') && !o.disabled); const s = o.parentElement; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  );
  await poll(
    async () =>
      (await call('/staff/orders', { token: ops })).orders.find(
        (o) => o.id === packed.id && o.driver,
      ),
    'the order is assigned',
  );
  step(
    `${label}: dispatch gives it to the driver on a shift, not the one off duty`,
  );

  // The driver's phone.
  await viewport(390);
  await send('Page.navigate', { url: driverApp });
  await wait(1000);
  await run('localStorage.clear(); sessionStorage.clear()');
  await send('Page.navigate', { url: driverApp });
  await wait(1000);
  await press('Driver, Sri Lanka');
  await see('Accept job');
  const errors = (await send('Page.getInstallabilityErrors'))
    .installabilityErrors;
  if (errors.length) {
    throw new Error(
      `The driver app cannot be installed: ${JSON.stringify(errors)}`,
    );
  }
  step(`${label}: the driver app meets the install requirements`);
  await press('Accept job');
  await see('Collect parcel');
  await press('Collect parcel');
  await see('Start delivery');
  await press('Start delivery');
  await see('Complete delivery');
  const mine = await run(
    `document.querySelector('[data-testid=job]')?.dataset.order`,
  );
  if (mine !== packed.orderNumber) {
    throw new Error('The driver sees a different job.');
  }
  const buyer = await login('buyer@demo.test');
  const placed = (await call('/orders', { token: buyer })).orders.find(
    (o) => o.id === packed.id,
  );
  step(`${label}: accept, collect and start, one after the other`);

  // The connection is lost while the driver finishes.
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await setByLabel('Delivery code from the recipient', placed.deliveryCode);
  if (await run(`document.body.innerText.includes('Cash received')`)) {
    await setByLabel(
      'Cash received',
      (placed.totals.grandTotal / 100).toFixed(2),
    );
  }
  await press('Complete delivery');
  await see('to send');
  const still = (await call('/staff/orders', { token: ops })).orders.find(
    (o) => o.id === packed.id,
  );
  if (still.status === 'delivered') {
    throw new Error('It was delivered while the phone was offline.');
  }
  step(`${label}: finishing offline waits on the phone`);

  await send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  const done = await poll(
    async () =>
      (await call('/staff/orders', { token: ops })).orders.find(
        (o) => o.id === packed.id && o.status === 'delivered',
      ),
    'the delivery reaches the server once the connection is back',
  );
  const deliveries = done.history.filter((h) => h.status === 'delivered');
  if (deliveries.length !== 1) {
    throw new Error('The delivery was recorded more than once.');
  }
  await until(
    `!document.body.innerText.includes('to send')`,
    'the queue empties',
  );
  step(`${label}: back online, it is delivered exactly once`);

  // The recipient's link shows it.
  const link = await call(`/orders/${packed.id}/tracking-link`, {
    method: 'POST',
    token: buyer,
  });
  await viewport(390);
  await open(new URL(link.url).pathname);
  await see('Delivered');
  const text = await run('document.body.innerText');
  if (text.includes(placed.deliveryCode) || text.includes('+9477')) {
    throw new Error('The recipient link shows private details.');
  }
  step(`${label}: the recipient link shows it delivered and nothing private`);
}

let failure;
try {
  for (const market of MARKETS) {
    for (const width of [1280, 390]) {
      await journey(market, width);
    }
  }
  await signedIn();
  await paying();
  await warehouse();
  await delivery();
  if (problems.length)
    throw new Error(`The page threw errors:\n${problems.join('\n')}`);
} catch (error) {
  failure = error;
} finally {
  socket.close();
  browser.kill();
  await wait(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // The browser may still hold files; the system cleans the folder later.
  }
}

if (failure) {
  console.error(`FAILED after ${passed} steps\n${failure.stack ?? failure}`);
  process.exit(1);
}
console.log(`\n${passed} steps passed`);
