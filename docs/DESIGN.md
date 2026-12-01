# Design

The storefront follows the layout and style of the "home 4" page of a grocery template (the Storly demo), and its inner pages (shop, product, cart, checkout, account, wishlist, compare, sign-in and password reset, about, contact, FAQ, blog, policies, 404), rebuilt in this project's own code. The template's multi-vendor pages (vendor lists, store pages, vendor dashboards) are not built because this is one store; its 21 alternative home layouts and shop layouts are covered by one home page and one shop page with a grid, list and column choice. The staff portal and driver app share the same colours and components.

## What was taken from the template, and what was not

| Taken as a reference | Built here, not copied |
|---|---|
| Page structure: two-row header, two large hero banners, benefits strip, category tiles, product tabs and grid, delivery banner, country banners, how-it-works cards, trust band, footer | All code and styles (written with this project's components) |
| Colour palette: deep teal, lime accent, pastel tiles, white pages | The logo (a cart carrying a leaf), all icons and the banner illustrations |
| Spacing, corner radius, button style (teal with lime text, lime on dark) | All words on the page, written for this business |

**Photos and the brand name of the template are not used.** If the client wants the template's exact photography and artwork, the template's licence must be bought and its files supplied. Until then, banners use illustrations and products without a photo show an illustrated tile.

## Colours

| Use | Value |
|---|---|
| Primary (buttons, links, headings) | `#04535c` |
| Primary, pressed | `#02414f` |
| Accent (call-to-action, icons on teal) | `#aaf27f` |
| Hero banner orange | `#ee5a1f` |
| Pastel tiles | `#ffeb69`, `#a0e2e0`, `#9ee872`, `#ffd6ef`, `#c0f2dc` |
| Border | `#dfe3e8` |
| Text / muted text | `#212529` / `#5c6772` |
| Discount, errors | `#cb0233` |

All values are tokens in `packages/ui/src/theme.css`; change them there and every app follows.

## Where things are

| Part | File |
|---|---|
| Colour tokens, fonts | `packages/ui/src/theme.css` |
| Buttons, fields, drawers, icons, logo | `packages/ui/src/` |
| Storefront header and menu | `apps/web/src/app/header.tsx` |
| Footer | `apps/web/src/app/footer.tsx` |
| Home page sections | `apps/web/src/app/home.tsx`, `(store)/page.tsx` |
| Banner illustrations | `apps/web/src/app/art.tsx` |
| Shared state (account, destination, cart, wishlist, compare, products) | `apps/web/src/app/store.tsx` |
| Product card, breadcrumbs, page frame | `apps/web/src/app/parts.tsx` |
| Shop, product, cart, checkout | `shop-view.tsx`, `product-view.tsx`, `cart-view.tsx`, `checkout.tsx` |
| Orders and the confirmation page | `apps/web/src/app/orders.tsx` |
| Account area (dashboard, addresses, profile) | `account-shell.tsx`, `account-pages.tsx` |
| Wishlist and compare | `apps/web/src/app/lists.tsx` |
| Sign-in, sign-up and password reset pages | `apps/web/src/app/auth-pages.tsx` |
| About, FAQ, blog and policy pages; their wording | `info-pages.tsx`, `content.ts` |
| Contact form | `apps/web/src/app/contact-form.tsx` |
| Page addresses | `apps/web/src/app/(store)/` (one folder per page) |

## Fonts

System fonts only (no downloads), with Arabic-capable fallbacks. To use a brand font, add it to `--font-sans` in `theme.css`.

## Replacing artwork with photos

The two hero banners and the two country banners are drawn in `home.tsx` and `art.tsx`. To use photography, put licensed images in `apps/web/public/` and replace the illustration element in each banner with an image.
