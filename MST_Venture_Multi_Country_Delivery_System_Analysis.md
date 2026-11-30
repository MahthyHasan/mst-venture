# MST Venture

## Multi-Country Commerce & Delivery Platform

### Initial Requirements Analysis and Product Definition

**Markets:** Sri Lanka and Qatar\
**Customer applications:** Next.js website and Flutter mobile
application\
**Driver application:** Flutter\
**Backend:** Next.js / TypeScript\
**Database:** MongoDB\
**Document status:** Initial product and architecture analysis

------------------------------------------------------------------------

# 1. Executive Summary

MST Venture will be a fully fledged, multi-country commerce and delivery
platform initially operating in **Sri Lanka** and **Qatar**.

The platform will allow customers to browse and purchase products based
on the **delivery destination**, rather than relying on the country in
which the customer is physically located.

A customer who is in Qatar must be able to place an order for products
available in Sri Lanka and have those products delivered to an address
in Sri Lanka. The reverse must also be supported: a customer in Sri
Lanka can order products available in Qatar for delivery to an eligible
Qatar address.

This is not an international parcel-shipping system. It is a
**cross-border ordering experience backed by local inventory, local
fulfilment, and local delivery operations** in the destination country.

The platform will use a shared application and backend foundation, with
country-specific catalogs, pricing, inventory, delivery zones, payment
configuration, tax rules, and operational teams.

MongoDB will be the primary database. The data model must support
country and branch isolation, strong order and inventory consistency,
auditable financial records, and future country expansion.

## Product vision

> Anyone, from anywhere, can purchase products available in a supported
> country and have them delivered to an eligible address in that country
> through the local fulfilment and delivery network.

------------------------------------------------------------------------

# 2. What We Are Building

MST Venture is a unified platform connecting:

-   Customers and recipients
-   Country-specific product catalogs
-   Stores, branches, and warehouses
-   Inventory and procurement teams
-   Order processing and fulfilment teams
-   Delivery managers and drivers
-   Payment providers and finance teams
-   Customer support and CRM teams
-   Business administrators and management

The initial markets are:

  Market      Country code   Currency   Local fulfilment
  ----------- -------------- ---------- ---------------------------------------------
  Sri Lanka   LK             LKR        Sri Lankan branches, warehouses and drivers
  Qatar       QA             QAR        Qatar branches, warehouses and drivers

The system must be designed so that adding another country later does
not require rebuilding the main commerce or delivery engines.

------------------------------------------------------------------------

# 3. Core Business Principle: Destination-Based Shopping

The most important business rule is:

**The selected delivery destination determines the shopping market.**

The customer's physical location, IP address, phone country code, or
account registration country must not independently determine which
products are displayed.

## 3.1 Example: Customer in Qatar ordering for Sri Lanka

1.  The customer opens the website or mobile app while in Qatar.
2.  The customer selects a saved Sri Lankan address or enters a new Sri
    Lankan delivery address.
3.  The backend validates that the address is serviceable.
4.  The platform resolves the destination market to Sri Lanka.
5.  The storefront loads the Sri Lankan catalog, prices, promotions,
    stock availability, and delivery options.
6.  The customer adds products to the cart and proceeds to checkout.
7.  The backend validates the cart against the Sri Lankan fulfilment
    location.
8.  The order is created for Sri Lankan operations.
9.  A Sri Lankan warehouse or store picks and packs the order.
10. A Sri Lankan driver delivers it to the recipient.

The customer may be in Qatar, but the order is fulfilled in Sri Lanka.

## 3.2 Reverse example: Customer in Sri Lanka ordering for Qatar

The same workflow applies in reverse. Selecting a Qatar delivery address
activates the Qatar shopping market, Qatar catalog, QAR pricing, Qatar
stock, Qatar delivery rules, and Qatar fulfilment operation.

## 3.3 Market resolution

The backend should resolve a shopping context from the selected delivery
address.

A conceptual shopping context may contain:

``` ts
type ShoppingContext = {
  destinationCountryCode: "LK" | "QA";
  currency: "LKR" | "QAR";
  deliveryAddressId: string;
  serviceable: boolean;
  fulfilmentLocationId?: string;
  deliveryZoneId?: string;
};
```

This context should be validated by the backend. A client must not be
trusted to submit an arbitrary country, price, delivery fee, stock
quantity, or tax amount.

------------------------------------------------------------------------

# 4. Customer and Recipient Model

The platform must distinguish the person placing an order from the
person receiving it.

For example:

  Role                   Example
  ---------------------- ----------------------------------------
  Buyer                  A customer physically located in Qatar
  Recipient              The buyer's family member in Sri Lanka
  Delivery destination   A Sri Lankan address
  Fulfilment operation   Sri Lankan warehouse
  Delivery team          Sri Lankan driver

The buyer owns the order and payment relationship. The recipient is the
person receiving the delivery.

Recipient details may include:

-   Recipient name
-   Recipient phone number
-   Delivery instructions
-   Relationship or optional label
-   Delivery address

Recipient access must not automatically expose the buyer's account,
saved payment methods, or private order information.

The buyer should be able to save multiple addresses in different
countries and choose a destination for each order.

------------------------------------------------------------------------

# 5. Applications and Portals

The platform should use a shared backend and consistent business rules
across all applications.

## 5.1 Customer Website --- Next.js

A responsive e-commerce website with:

-   Registration, login, and account management
-   Multiple saved addresses across supported countries
-   Destination country and address selection
-   Country-based catalog and product availability
-   Product categories, search, sorting, and filters
-   Product details, variants, and images
-   Cart and checkout
-   Country-specific delivery fees and available slots
-   Eligible payment methods
-   Order history and order details
-   Order tracking
-   Cancellations and refund status
-   Promotions, coupons, and loyalty features
-   Recipient information and delivery instructions
-   Notifications and customer support

## 5.2 Customer Mobile Application --- Flutter

Android and iOS application supporting the customer website's core
shopping features.

The Flutter app must use the same backend APIs and server-side business
rules as the website. It must not independently calculate authoritative
prices, taxes, stock, or delivery fees.

## 5.3 Driver Mobile Application --- Flutter

A dedicated application for drivers operating in Sri Lanka and Qatar.

Capabilities:

-   Secure driver authentication
-   Driver profile, shift, and availability
-   Assigned delivery list
-   Delivery acceptance and status updates
-   Pickup confirmation
-   Navigation hand-off or map integration
-   Location sharing during active delivery, subject to permissions
-   Recipient contact details required for the assigned delivery
-   OTP verification
-   Proof of delivery
-   Failed delivery and rescheduling workflows
-   Cash-on-delivery collection recording
-   Delivery history and performance

Drivers must only access deliveries assigned to them or otherwise
explicitly authorized by their operational role.

## 5.4 Management Portal --- Next.js

One management portal with role-based modules and country-level access
controls.

Recommended modules:

1.  Global administration
2.  Country and market configuration
3.  Branch and warehouse management
4.  Product and catalog management
5.  Country-specific pricing and promotions
6.  Inventory management
7.  Order management
8.  Picking and packing
9.  Delivery dispatch and driver management
10. Customer management and CRM
11. Supplier and procurement management
12. Customer support
13. Payments, refunds, and finance
14. Reports and analytics
15. Roles, permissions, and audit logs

The management portal can be one deployable Next.js application
initially. Different staff roles see only the modules and records they
are authorized to access.

------------------------------------------------------------------------

# 6. Country-Based Business Rules

Each country must have its own operational configuration.

  Capability              Sri Lanka                  Qatar
  ----------------------- -------------------------- ----------------------
  Country code            LK                         QA
  Currency                LKR                        QAR
  Catalog availability    Sri Lankan market          Qatar market
  Inventory               Sri Lankan locations       Qatar locations
  Warehouses              Sri Lankan warehouses      Qatar warehouses
  Delivery zones          Sri Lankan zones           Qatar zones
  Drivers                 Sri Lankan drivers         Qatar drivers
  Delivery fees           Sri Lankan rules           Qatar rules
  Delivery slots          Sri Lankan schedules       Qatar schedules
  Tax configuration       Sri Lankan rules           Qatar rules
  Promotions              Sri Lankan campaigns       Qatar campaigns
  Payment providers       Configured for Sri Lanka   Configured for Qatar
  Operational reporting   Sri Lankan reports         Qatar reports

A product can be shared across both markets or enabled in only one
market. Product availability, price, stock, tax treatment, and
promotions must be configured per market or fulfilment location as
required.

A shared product record must not imply that the product is automatically
sellable in every country.

------------------------------------------------------------------------

# 7. MongoDB Database Strategy

MongoDB will be the primary database for the platform.

The database design should use a **shared multi-country data model**,
not separate application databases for Sri Lanka and Qatar.

Country-specific records should carry explicit market, branch, or
fulfilment-location references. Access to those records must be enforced
by backend authorization and query scoping.

## 7.1 Recommended database principles

-   Use MongoDB with a supported production replica-set or sharded
    deployment topology as appropriate.
-   Use stable identifiers, preferably MongoDB ObjectIds or UUIDs
    consistently.
-   Add `countryCode`, `organizationId`, `branchId`, and
    `fulfilmentLocationId` where relevant.
-   Use indexes for frequent filters and lookups.
-   Use schema validation and application-level validation.
-   Use MongoDB transactions for critical multi-document workflows where
    supported by the deployment topology.
-   Use atomic conditional updates for stock reservation and other
    contention-sensitive operations.
-   Store money as integer minor units where the currency's minor-unit
    rules are known, or use a carefully defined Decimal128 strategy.
    Never use JavaScript floating-point arithmetic as the authoritative
    money representation.
-   Store timestamps in UTC and retain the applicable market time zone
    for scheduling and display.
-   Keep historical order, price, tax, and address snapshots where later
    edits must not change past records.
-   Use immutable financial and stock movement records rather than
    relying only on mutable totals.
-   Define retention, backup, restore, and audit requirements before
    production.

## 7.2 Suggested MongoDB collections

  -----------------------------------------------------------------------
  Domain                              Collections
  ----------------------------------- -----------------------------------
  Organization and markets            `organizations`, `countries`,
                                      `markets`, `branches`, `warehouses`

  Identity and access                 `users`, `customerProfiles`,
                                      `staffProfiles`, `roles`,
                                      `permissions`, `sessions`,
                                      `auditLogs`

  Customer locations                  `addresses`, `deliveryZones`,
                                      `deliverySlots`

  Catalog                             `products`, `productVariants`,
                                      `categories`, `brands`,
                                      `productMarketSettings`

  Pricing                             `priceLists`, `productPrices`,
                                      `taxRules`, `promotionRules`

  Inventory                           `inventoryBalances`,
                                      `inventoryBatches`,
                                      `stockMovements`,
                                      `stockReservations`,
                                      `stockAdjustments`

  Commerce                            `carts`, `orders`, `orderEvents`,
                                      `cancellations`, `substitutions`

  Payments                            `paymentIntents`, `payments`,
                                      `paymentAttempts`,
                                      `paymentWebhookEvents`, `refunds`,
                                      `settlements`

  Delivery                            `drivers`, `vehicles`,
                                      `deliveryAssignments`,
                                      `deliveryEvents`, `deliveryProofs`,
                                      `driverShifts`,
                                      `driverLocationEvents`

  Procurement                         `suppliers`, `purchaseOrders`,
                                      `goodsReceipts`, `supplierInvoices`

  CRM and support                     `customerTags`, `coupons`,
                                      `loyaltyAccounts`,
                                      `loyaltyTransactions`,
                                      `supportTickets`, `supportMessages`

  Platform operations                 `outboxEvents`, `idempotencyKeys`,
                                      `notificationJobs`,
                                      `integrationLogs`, `featureFlags`
  -----------------------------------------------------------------------

Collections should be finalized during detailed schema design. Not every
entity must become a separate collection: small, bounded, tightly owned
subdocuments can be embedded where that improves consistency and access
patterns.

## 7.3 Embedding versus referencing

Use embedding when data is small, bounded, and normally read or updated
with its parent.

Examples:

-   Order item snapshots inside an order
-   Delivery address snapshot inside an order
-   Tax and price breakdown snapshots inside an order
-   Small product attributes inside a product variant
-   A bounded list of delivery instructions

Use references when records are independently managed, potentially
large, shared, or frequently queried independently.

Examples:

-   Users and staff profiles
-   Products and categories
-   Warehouses and inventory records
-   Orders and payment records
-   Drivers and delivery assignments
-   Suppliers and purchase orders
-   Audit logs and stock movement history

Avoid unbounded arrays such as an entire order history embedded in a
customer document or every stock movement embedded in an inventory
document.

## 7.4 Example: Product and market availability

A shared product can be represented separately from its market-specific
settings.

``` json
{
  "_id": "product_id",
  "sku": "RICE-001",
  "name": "White Rice",
  "categoryId": "category_id",
  "status": "active"
}
```

A market-specific product configuration:

``` json
{
  "_id": "market_product_id",
  "productId": "product_id",
  "countryCode": "LK",
  "isAvailable": true,
  "currency": "LKR",
  "price": 450,
  "taxCategoryId": "tax_category_id"
}
```

A separate configuration may exist for Qatar with `countryCode: "QA"`
and its own currency, price, tax treatment, and availability.

Inventory should be maintained at the actual warehouse or fulfilment
location, not merely at country level.

## 7.5 Example: Order document

An order must preserve the commercial facts that applied when it was
placed.

``` json
{
  "_id": "order_id",
  "orderNumber": "LK-2026-000001",
  "buyerUserId": "buyer_user_id",
  "recipient": {
    "name": "Recipient Name",
    "phone": "recipient_phone"
  },
  "market": {
    "countryCode": "LK",
    "currency": "LKR",
    "timeZone": "Asia/Colombo"
  },
  "fulfilment": {
    "branchId": "branch_id",
    "warehouseId": "warehouse_id"
  },
  "deliveryAddressSnapshot": {
    "line1": "Address line",
    "city": "Colombo",
    "countryCode": "LK"
  },
  "items": [
    {
      "productId": "product_id",
      "sku": "RICE-001",
      "productName": "White Rice",
      "quantity": 2,
      "unitPrice": 450,
      "lineTotal": 900
    }
  ],
  "totals": {
    "subtotal": 900,
    "discount": 0,
    "tax": 0,
    "deliveryFee": 250,
    "grandTotal": 1150
  },
  "status": "pending_payment",
  "createdAt": "2026-11-26T10:00:00.000Z"
}
```

This is illustrative only. Production schema must define exact money
units, decimal handling, validation, required fields, and status
transitions. The order's currency and snapshots must not change if the
catalog or customer address is later edited.

------------------------------------------------------------------------

# 8. Critical MongoDB Consistency Requirements

MongoDB is suitable for this platform, but the application must
deliberately protect critical business operations.

## 8.1 Inventory reservation

The system must prevent two customers from purchasing the same final
unit.

A stock reservation should use an atomic conditional update or a
transactionally coordinated reservation workflow.

Conceptual example:

``` js
const result = await inventoryBalances.updateOne(
  {
    _id: inventoryId,
    availableQuantity: { $gte: requestedQuantity }
  },
  {
    $inc: {
      availableQuantity: -requestedQuantity,
      reservedQuantity: requestedQuantity
    }
  }
);

if (result.modifiedCount !== 1) {
  throw new Error("Insufficient stock");
}
```

The actual implementation must also create a reservation record, handle
expiry, and ensure the stock movement and order workflow remain
consistent. A single update alone is not a complete reservation
workflow.

## 8.2 Order creation

Checkout should:

1.  Validate the buyer and destination address.
2.  Resolve the destination market and eligible fulfilment location.
3.  Recalculate product prices and promotions on the backend.
4.  Validate stock and delivery-slot capacity.
5.  Create an idempotent checkout attempt.
6.  Reserve inventory safely.
7.  Create the order and its immutable snapshots.
8.  Initiate payment where required.
9.  Confirm the order only after the required payment confirmation or
    authorized COD workflow.

Use transactions where multiple MongoDB documents must commit together.
If external services are involved, use a durable state machine,
idempotency, retry handling, and compensating actions rather than
assuming a database transaction can include a payment provider.

## 8.3 Payment processing

-   Never trust a frontend payment-success redirect as proof of payment.
-   Verify provider webhook signatures.
-   Store provider event identifiers and prevent duplicate processing.
-   Check the expected amount and currency.
-   Keep payment attempts, successful payments, refunds, and settlements
    distinguishable.
-   Make webhook handling idempotent.
-   Reconcile payment-provider records with internal orders and finance
    records.

## 8.4 Stock and financial auditability

Keep append-only records for:

-   Stock movements
-   Inventory adjustments
-   Payment events
-   Refund events
-   COD collections
-   Financial ledger entries
-   Sensitive administrative actions

Current balance documents can be maintained for fast reads, but the
movement or ledger records must provide the audit trail.

------------------------------------------------------------------------

# 9. Backend Architecture

The backend will be implemented using Next.js and TypeScript, with a
clear separation between API routes, application services, domain logic,
data access, and background processing.

Recommended logical modules:

1.  Authentication and identity
2.  Users, roles, and permissions
3.  Countries and market configuration
4.  Branches and warehouses
5.  Addresses and delivery zones
6.  Catalog and product availability
7.  Pricing, taxes, and promotions
8.  Cart and checkout
9.  Inventory and reservations
10. Orders and fulfilment
11. Payment orchestration
12. Delivery and drivers
13. Notifications
14. CRM and loyalty
15. Suppliers and procurement
16. Customer support
17. Finance and reporting
18. Audit and integrations

## 9.1 Important implementation note

Next.js can provide the backend API layer, but long-running work should
not depend on a web request remaining open.

Use a separate worker process for tasks such as:

-   Payment webhook processing
-   Notification delivery
-   Reservation expiry
-   Order event processing
-   Scheduled reports
-   Retryable integrations
-   Bulk imports and exports

A queue such as BullMQ with Redis can support background jobs. Critical
business events should also be persisted in MongoDB so that Redis is not
the only record of work that must happen.

Use versioned APIs, such as `/api/v1`, and publish OpenAPI
documentation.

------------------------------------------------------------------------

# 10. Delivery Management

Delivery operations are country-specific and must be linked to the
order's fulfilment market.

## Capabilities

-   Country-specific delivery zones
-   Address serviceability checks
-   Delivery fee rules
-   Delivery slot capacity
-   Driver profiles and shifts
-   Driver availability
-   Manual and assisted dispatch
-   Driver assignment
-   Pickup and delivery status events
-   Live location sharing during active deliveries
-   OTP and proof of delivery
-   Failed delivery and rescheduling
-   COD collection and reconciliation
-   Delivery performance reporting

The system must not assign a Sri Lankan order to a Qatar driver or
expose one country's delivery operations to unauthorized staff in
another country.

Location tracking should be limited to operational needs and appropriate
consent, access, retention, and privacy controls.

------------------------------------------------------------------------

# 11. Payment and Currency Strategy

The destination market determines the order's commercial currency by
default:

-   Sri Lankan delivery order: LKR
-   Qatar delivery order: QAR

However, a buyer may be physically located in another country. The
platform must decide whether the buyer can pay only in the destination
currency or use an eligible alternative payment currency through a
payment provider.

These are separate concepts:

-   **Order currency:** The currency in which the destination-market
    order is priced and recorded.
-   **Payment currency:** The currency actually charged by the selected
    payment method, if conversion or multi-currency charging is
    supported.
-   **Settlement currency:** The currency in which the business receives
    funds from the provider.

The system must retain the original order amount and currency, any
conversion rate and converted amount, provider charge reference, fees,
and settlement details.

Payment providers and merchant accounts must be confirmed separately for
Sri Lanka and Qatar. Provider support for international cards, local
payment methods, refunds, and settlement currencies must be validated
before implementation.

------------------------------------------------------------------------

# 12. Security and Country-Level Access Control

The platform should use role-based access control combined with
resource-level authorization.

Suggested roles:

-   Global Super Admin
-   Country Admin
-   Branch Manager
-   Warehouse Manager
-   Warehouse Staff
-   Order Manager
-   Delivery Manager
-   Driver
-   Finance Manager
-   Accountant
-   CRM Manager
-   Customer Support Agent
-   Supplier Admin
-   Supplier Staff
-   Customer

Every sensitive backend request must verify:

1.  The user is authenticated.
2.  The user has the required permission.
3.  The user is authorized for the requested country, branch, or
    warehouse.
4.  The target record belongs to an authorized scope.
5.  The requested operation is valid for the record's current state.

Country filtering must be enforced on the backend, not merely by hiding
UI elements.

Additional controls:

-   Password hashing with a modern password-hashing algorithm
-   Refresh-token rotation and session revocation
-   Rate limiting
-   Input validation
-   Secure secrets management
-   HTTPS
-   Audit logging
-   Secure file uploads
-   Backup and restore testing
-   Payment-provider webhook verification

------------------------------------------------------------------------

# 13. Reporting and Management

The business should be able to monitor each market separately and the
overall business collectively.

## Country-level reports

-   Orders and sales
-   Revenue and refunds
-   Product performance
-   Inventory and stock movement
-   Warehouse fulfilment performance
-   Delivery completion and failure rates
-   Driver performance
-   Payment and settlement reconciliation
-   COD reconciliation
-   Customer growth and retention

## Global reports

-   Sri Lanka versus Qatar performance
-   Combined order volume
-   Combined revenue with clear currency separation or an explicitly
    configured reporting conversion
-   Country-wise profitability
-   Market growth
-   Product performance by market

Never add LKR and QAR values together as if they were the same currency.
Consolidated financial reporting must use an explicit reporting currency
and retain the exchange-rate basis and reporting date.

------------------------------------------------------------------------

# 14. Recommended Development Phases

The project should be delivered in controlled phases. The two countries
should be represented in the architecture from the beginning, even if
operational rollout is staged.

  -----------------------------------------------------------------------
  Phase                               Scope
  ----------------------------------- -----------------------------------
  01                                  Requirements validation,
                                      architecture, MongoDB data model,
                                      repository and CI/CD

  02                                  Authentication, users, roles,
                                      country and market configuration

  03                                  Branches, warehouses, addresses and
                                      delivery zones

  04                                  Product catalog, market
                                      availability, pricing and inventory

  05                                  Customer website and Flutter
                                      customer app

  06                                  Cart, checkout, order management
                                      and payment integration

  07                                  Warehouse fulfilment and stock
                                      reservation

  08                                  Driver Flutter app, dispatch and
                                      delivery management

  09                                  Live tracking, notifications and
                                      proof of delivery

  10                                  CRM, supplier, support and finance
                                      modules

  11                                  Country-wise reporting, security,
                                      QA and production rollout
  -----------------------------------------------------------------------

A reliable delivery timeline should be estimated after confirming team
size, detailed scope, payment integrations, operational workflows, and
whether both markets launch simultaneously.

------------------------------------------------------------------------

# 15. MVP Acceptance Criteria

The first production release should not be considered complete until the
following scenarios work end to end.

## Customer and market

-   A customer can register and maintain multiple addresses.
-   A customer can select an address in Sri Lanka or Qatar.
-   The selected destination determines the shopping market.
-   A customer in Qatar can order Sri Lankan products for a Sri Lankan
    address.
-   A customer in Sri Lanka can order Qatar products for a Qatar
    address.
-   Unavailable products and unsupported delivery addresses are rejected
    correctly.

## Catalog and inventory

-   Products can be enabled or disabled per market.
-   Prices and currency are market-specific.
-   Stock is tracked by fulfilment location.
-   Concurrent checkout cannot oversell stock.
-   Reservations expire and release stock correctly.

## Orders and payments

-   Orders preserve buyer, recipient, destination, fulfilment, currency,
    and price snapshots.
-   Duplicate checkout requests do not create duplicate orders.
-   Payment webhooks are verified and idempotent.
-   Payment amount and currency are checked.
-   Refunds and failed payments are handled consistently.
-   COD collections can be reconciled.

## Delivery

-   Orders are assigned to the correct country's fulfilment operation.
-   Drivers only see authorized deliveries.
-   Customers can receive relevant tracking updates.
-   OTP or proof of delivery is recorded.
-   Failed deliveries and rescheduling are supported.

## Administration and security

-   Country-level access controls are enforced by the backend.
-   Global administrators can view authorized cross-country reports.
-   Sensitive actions are audited.
-   Backup and recovery procedures are tested.

------------------------------------------------------------------------

# 16. Decisions to Confirm Before Detailed Design

These questions affect the database model, payment architecture,
operational workflows, and user experience.

1.  **Customer accounts:** One global account for both countries, or
    separate country shopping profiles under one account?
2.  **Mobile applications:** Customer app and driver app only, or should
    warehouse staff also have a Flutter application?
3.  **Payment currency:** Must buyers pay in the destination currency,
    or should eligible buyers be able to pay in their own country's
    currency?
4.  **Operations:** Should each country have independent administrators
    and operational teams, with a global Super Admin?
5.  **Product scope:** Groceries only, groceries plus household
    essentials, or a broader multi-category catalog?
6.  **Launch approach:** Launch Sri Lanka and Qatar simultaneously, or
    launch one market first while preparing the second?
7.  **Fulfilment model:** Will each country operate its own warehouses
    and delivery fleet, or will third-party stores and delivery partners
    also be supported?

------------------------------------------------------------------------

# 17. Final Product Definition

MST Venture will be a **MongoDB-powered, multi-country commerce and
local delivery platform** built with Next.js, TypeScript, and Flutter.

Its defining capability is destination-based shopping:

-   The customer can be located in any supported or permitted location.
-   The customer chooses where the order must be delivered.
-   The platform activates that destination country's catalog and
    commercial rules.
-   The order is fulfilled using local inventory.
-   A local delivery team completes the delivery.
-   The buyer can track and manage the order remotely.

Sri Lanka and Qatar will be the initial markets, while the architecture
will provide a controlled path to additional countries.

**The central engineering rule:** One shared platform, destination-aware
commerce, country-specific operations, and reliable order, inventory,
payment, and delivery workflows.
