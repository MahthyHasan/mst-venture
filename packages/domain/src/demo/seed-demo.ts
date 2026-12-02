import type { CountryCode, RoleAssignment } from '@mst/contracts';
import {
  connectDatabase,
  DEFAULT_BATCH,
  getModels,
  resetDatabase,
  type ResetOptions,
} from '@mst/db';
import { hashPassword } from '../identity/passwords.js';

/** For local demonstrations only. */
export const DEMO_PASSWORD = 'demo-password-123';

export const DEMO_ACCOUNTS: {
  email: string;
  name: string;
  roles: RoleAssignment[];
}[] = [
  { email: 'buyer@demo.test', name: 'Nimal Perera', roles: [] },
  {
    email: 'admin@demo.test',
    name: 'Group Admin',
    roles: [{ role: 'super_admin' }],
  },
  {
    email: 'lk.ops@demo.test',
    name: 'Colombo Operations',
    roles: [{ role: 'country_admin', countryCode: 'LK' }],
  },
  {
    email: 'qa.ops@demo.test',
    name: 'Doha Operations',
    roles: [{ role: 'country_admin', countryCode: 'QA' }],
  },
  {
    email: 'lk.warehouse@demo.test',
    name: 'Nuwan (Warehouse, Sri Lanka)',
    roles: [{ role: 'warehouse_staff', countryCode: 'LK' }],
  },
  {
    email: 'lk.driver@demo.test',
    name: 'Kasun (Driver, Sri Lanka)',
    roles: [{ role: 'driver', countryCode: 'LK' }],
  },
  {
    email: 'qa.driver@demo.test',
    name: 'Imran (Driver, Qatar)',
    roles: [{ role: 'driver', countryCode: 'QA' }],
  },
  {
    email: 'lk.driver2@demo.test',
    name: 'Dilani (Driver, Sri Lanka, off duty)',
    roles: [{ role: 'driver', countryCode: 'LK' }],
  },
];

/** Vehicles, driver details and shifts for the demonstration drivers. */
const DEMO_DRIVERS: {
  email: string;
  countryCode: CountryCode;
  phone: string;
  plate: string;
  kind: 'bike' | 'car' | 'van';
  /** `running`: on a shift now. `planned`: a shift that starts now, for the driver to start. */
  shift?: 'running' | 'planned';
}[] = [
  {
    email: 'lk.driver@demo.test',
    countryCode: 'LK',
    phone: '+94771110001',
    plate: 'WP BIK-1234',
    kind: 'bike',
    shift: 'running',
  },
  {
    email: 'qa.driver@demo.test',
    countryCode: 'QA',
    phone: '+97455110001',
    plate: '123456',
    kind: 'car',
    shift: 'planned',
  },
  {
    email: 'lk.driver2@demo.test',
    countryCode: 'LK',
    phone: '+94771110002',
    plate: 'WP VAN-5678',
    kind: 'van',
  },
];

// Delivery fees in minor units (cents).
// [west, south, east, north] of the demonstration delivery zones.
const ZONE_BOXES: Record<CountryCode, [number, number, number, number]> = {
  LK: [79.8, 6.8, 79.95, 7.0],
  QA: [51.4, 25.2, 51.6, 25.4],
};
const ZONE_FEES: Record<
  CountryCode,
  { baseFee: number; freeOverSubtotal: number }
> = {
  LK: { baseFee: 35_000, freeOverSubtotal: 1_000_000 },
  QA: { baseFee: 1_000, freeOverSubtotal: 30_000 },
};
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const DEMO_SLOTS = [
  {
    label: 'Morning',
    days: EVERY_DAY,
    start: '09:00',
    end: '13:00',
    capacity: 20,
    cutoffMinutes: 120,
  },
  {
    label: 'Afternoon',
    days: EVERY_DAY,
    start: '14:00',
    end: '18:00',
    capacity: 20,
    cutoffMinutes: 120,
  },
];

const AREAS: Record<CountryCode, [string, string, number][]> = {
  LK: [
    ['colombo', 'Colombo', 35_000],
    ['dehiwala', 'Dehiwala–Mount Lavinia', 40_000],
    ['kandy', 'Kandy', 60_000],
    ['galle', 'Galle', 65_000],
  ],
  QA: [
    ['doha', 'Doha', 1_000],
    ['al-rayyan', 'Al Rayyan', 1_200],
    ['al-wakrah', 'Al Wakrah', 1_500],
    ['lusail', 'Lusail', 1_500],
  ],
};

// [sku, name, Arabic name, category, unit, icon, LKR price, QAR price].
// A missing price means the product is not sold in that country.
const PRODUCTS: [
  string,
  string,
  string,
  string,
  string,
  string,
  number | undefined,
  number | undefined,
][] = [
  [
    'RICE-5KG',
    'Samba rice',
    'أرز سامبا',
    'Staples',
    '5 kg',
    '🍚',
    165_000,
    3_200,
  ],
  ['DHAL-1KG', 'Red lentils', 'عدس أحمر', 'Staples', '1 kg', '🫘', 48_000, 950],
  [
    'FLOUR-1KG',
    'Wheat flour',
    'طحين القمح',
    'Staples',
    '1 kg',
    '🌾',
    24_000,
    600,
  ],
  [
    'TEA-400G',
    'Ceylon tea',
    'شاي سيلان',
    'Drinks',
    '400 g',
    '🍵',
    98_000,
    2_400,
  ],
  ['MILK-1L', 'Fresh milk', 'حليب طازج', 'Dairy', '1 L', '🥛', 52_000, 700],
  ['EGGS-10', 'Eggs', 'بيض', 'Dairy', '10 pack', '🥚', 55_000, 1_100],
  ['BANANA-1KG', 'Bananas', 'موز', 'Fresh', '1 kg', '🍌', 30_000, 650],
  ['COCONUT-1', 'Coconut', 'جوز الهند', 'Fresh', 'each', '🥥', 14_000, 500],
  ['SOAP-4', 'Bath soap', 'صابون', 'Household', '4 pack', '🧼', 62_000, 1_350],
  [
    'JAGGERY-500G',
    'Kithul jaggery',
    'سكر النخيل',
    'Staples',
    '500 g',
    '🍯',
    75_000,
    undefined,
  ],
  [
    'DATES-1KG',
    'Khalas dates',
    'تمر خلاص',
    'Fresh',
    '1 kg',
    '🌴',
    undefined,
    2_800,
  ],
  ['LABAN-1L', 'Laban', 'لبن', 'Dairy', '1 L', '🧃', undefined, 800],
];

/** Erases a local project database and fills it with demonstration data. */
export async function seedDemo(
  uri: string,
  nodeEnv: string,
  options: ResetOptions = {},
): Promise<void> {
  // Refuses anything but a local, non-production project database.
  await resetDatabase(uri, nodeEnv, options);
  const connection = await connectDatabase(uri);
  try {
    const models = getModels(connection);
    const organization = await models.Organization.findOne().orFail();
    const organizationId = organization._id;
    await models.Market.updateMany({}, { isEnabled: true });
    // Bank transfer is offered in both markets; the details are examples.
    await models.Market.updateOne(
      { countryCode: 'LK' },
      {
        $set: {
          'payment.bankTransferEnabled': true,
          'payment.bankDetails':
            'Demo Bank, Colombo. Account name: MST Venture (Pvt) Ltd. Account number: 000-000-0000 (example only).',
        },
      },
    );
    await models.Market.updateOne(
      { countryCode: 'QA' },
      {
        $set: {
          'payment.bankTransferEnabled': true,
          'payment.bankDetails':
            'Demo Bank, Doha. Account name: MST Venture WLL. IBAN: QA00 0000 0000 0000 (example only).',
        },
      },
    );

    // One branch and one warehouse in each country, to start from.
    for (const [countryCode, place] of [
      ['LK', 'Colombo'],
      ['QA', 'Doha'],
    ] as const) {
      const [branch] = await models.Branch.create([
        {
          organizationId,
          countryCode,
          code: `${place.toLowerCase()}-main`,
          name: `${place} main branch`,
          isEnabled: true,
        },
      ]);
      const [warehouse] = await models.Warehouse.create([
        {
          organizationId,
          countryCode,
          code: `${place.toLowerCase()}-warehouse`,
          name: `${place} warehouse`,
          branchId: branch!._id,
          isEnabled: true,
        },
      ]);

      // One delivery zone around each city, with the same fee as its area.
      const [west, south, east, north] = ZONE_BOXES[countryCode];
      await models.Zone.create([
        {
          organizationId,
          countryCode,
          code: place.toLowerCase(),
          name: `${place} city`,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [west, south],
                [east, south],
                [east, north],
                [west, north],
                [west, south],
              ],
            ],
          },
          warehouseId: warehouse!._id,
          feeRule: ZONE_FEES[countryCode],
          slots: DEMO_SLOTS,
          isEnabled: true,
        },
      ]);
    }

    const passwordHash = await hashPassword(DEMO_PASSWORD);
    const [, admin] = await models.User.create(
      DEMO_ACCOUNTS.map((account) => ({
        organizationId,
        ...account,
        passwordHash,
      })),
      { ordered: true },
    );

    const at = Date.now();
    for (const driver of DEMO_DRIVERS) {
      const user = await models.User.findOne({ email: driver.email }).lean();
      const vehicle = await models.Vehicle.create({
        organizationId,
        countryCode: driver.countryCode,
        plate: driver.plate,
        kind: driver.kind,
        status: 'active',
      });
      await models.DriverProfile.create({
        organizationId,
        countryCode: driver.countryCode,
        userId: user!._id,
        phone: driver.phone,
        vehicleId: vehicle._id,
        availability: 'available',
      });
      if (driver.shift) {
        await models.Shift.create({
          organizationId,
          countryCode: driver.countryCode,
          driverUserId: user!._id,
          vehicleId: vehicle._id,
          startsAt: new Date(at - 60 * 60_000),
          endsAt: new Date(at + 15 * 3600_000),
          status: driver.shift === 'running' ? 'active' : 'scheduled',
          ...(driver.shift === 'running' && { startedAt: new Date(at) }),
        });
      }
    }

    for (const [countryCode, areas] of Object.entries(AREAS)) {
      await models.DeliveryArea.create(
        areas.map(([code, name, deliveryFee]) => ({
          organizationId,
          countryCode: countryCode as CountryCode,
          code,
          name,
          deliveryFee,
        })),
        { ordered: true },
      );
    }

    const categories = await models.Category.find({ organizationId }).lean();
    const standardTax = await models.TaxCategory.findOne({
      organizationId,
      code: 'standard',
    }).lean();
    for (const [sku, name, nameAr, category, unit, , lk, qa] of PRODUCTS) {
      const product = await models.Product.create({
        organizationId,
        sku,
        name,
        nameAr,
        category,
        categoryId: categories.find((c) => c.name === category)?._id,
        ...(standardTax && { taxCategoryId: standardTax._id }),
        isPerishable: category === 'Fresh' || category === 'Dairy',
        unit,
      });
      for (const [countryCode, price] of [
        ['LK', lk],
        ['QA', qa],
      ] as const) {
        if (price === undefined) continue;
        // One product is nearly sold out, to show stock protection.
        const available = sku === 'COCONUT-1' ? 3 : 40;
        const shared = { organizationId, countryCode, productId: product._id };
        const item = await models.MarketProduct.create({
          ...shared,
          price,
          isAvailable: true,
          available,
          reserved: 0,
        });
        await models.PriceChange.create({
          ...shared,
          marketProductId: item._id,
          price,
          actorUserId: admin!._id,
          reason: 'opening price',
        });
        // All stock sits in a batch of a warehouse; this one never expires.
        const warehouse = await models.Warehouse.findOne({
          countryCode,
        }).orFail();
        const batch = await models.StockBatch.create({
          ...shared,
          warehouseId: warehouse._id,
          batchNumber: DEFAULT_BATCH,
          quantity: available,
          reserved: 0,
          receivedAt: new Date(),
        });
        await models.StockMovement.create({
          ...shared,
          warehouseId: warehouse._id,
          batchId: batch._id,
          kind: 'opening',
          availableChange: available,
          reservedChange: 0,
          reason: 'opening stock',
          actorUserId: admin!._id,
        });
      }
    }

    // Barcodes to scan when picking (examples), and bananas sold by weight.
    const everyProduct = await models.Product.find({ organizationId }).sort({
      sku: 1,
    });
    for (const [index, product] of everyProduct.entries()) {
      await models.Product.updateOne(
        { _id: product._id },
        {
          $set: {
            barcode: `47900${String(index + 1).padStart(8, '0')}`,
            ...(product.sku === 'BANANA-1KG' && {
              isVariableWeight: true,
              unitWeightGrams: 1000,
            }),
          },
        },
      );
    }

    // Two discount codes to try at checkout.
    await models.Coupon.create([
      {
        organizationId,
        countryCode: 'LK',
        code: 'WELCOME10',
        description: '10% off, up to Rs 1,000, on orders over Rs 1,500',
        kind: 'percent',
        value: 1000,
        maxDiscount: 100_000,
        minSubtotal: 150_000,
        used: 0,
        isActive: true,
      },
      {
        organizationId,
        countryCode: 'QA',
        code: 'WELCOME10',
        description: 'QAR 10 off orders over QAR 50',
        kind: 'fixed',
        value: 1000,
        minSubtotal: 5000,
        used: 0,
        isActive: true,
      },
    ]);
  } finally {
    await connection.close();
  }
}
