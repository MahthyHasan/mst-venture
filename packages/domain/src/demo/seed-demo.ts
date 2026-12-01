import type { CountryCode, RoleAssignment } from '@mst/contracts';
import { getModels, resetDatabase, connectDatabase } from '@mst/db';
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
    email: 'lk.driver@demo.test',
    name: 'Kasun (Driver, Sri Lanka)',
    roles: [{ role: 'driver', countryCode: 'LK' }],
  },
  {
    email: 'qa.driver@demo.test',
    name: 'Imran (Driver, Qatar)',
    roles: [{ role: 'driver', countryCode: 'QA' }],
  },
];

// Delivery fees in minor units (cents).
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
export async function seedDemo(uri: string, nodeEnv: string): Promise<void> {
  // Refuses anything but a local, non-production project database.
  await resetDatabase(uri, nodeEnv);
  const connection = await connectDatabase(uri);
  try {
    const models = getModels(connection);
    const organization = await models.Organization.findOne().orFail();
    const organizationId = organization._id;
    await models.Market.updateMany({}, { isEnabled: true });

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
      await models.Warehouse.create([
        {
          organizationId,
          countryCode,
          code: `${place.toLowerCase()}-warehouse`,
          name: `${place} warehouse`,
          branchId: branch!._id,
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

    for (const [sku, name, nameAr, category, unit, , lk, qa] of PRODUCTS) {
      const product = await models.Product.create({
        organizationId,
        sku,
        name,
        nameAr,
        category,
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
        await models.MarketProduct.create({
          ...shared,
          price,
          isAvailable: true,
          available,
          reserved: 0,
        });
        await models.StockMovement.create({
          ...shared,
          availableChange: available,
          reservedChange: 0,
          reason: 'opening stock',
          actorUserId: admin!._id,
        });
      }
    }
  } finally {
    await connection.close();
  }
}
