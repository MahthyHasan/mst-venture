import type { Connection } from 'mongoose';
import { MARKET_DEFINITIONS } from './countries.js';
import { getModels } from './models.js';

export const SEED_ORGANIZATION = {
  slug: 'mst-venture',
  name: 'MST Venture',
} as const;

/**
 * Creates the organization and both markets. Safe to run repeatedly: a market
 * that already exists keeps its on/off flag.
 */
/** The categories every installation starts with. */
export const STARTER_CATEGORIES = [
  ['staples', 'Staples', 'المواد الأساسية'],
  ['dairy', 'Dairy', 'الألبان'],
  ['fresh', 'Fresh', 'الطازج'],
  ['drinks', 'Drinks', 'المشروبات'],
  ['household', 'Household', 'المنزلية'],
] as const;

export async function seedDatabase(connection: Connection): Promise<void> {
  const { Organization, Market, Category, TaxCategory } = getModels(connection);

  const organization = await Organization.findOneAndUpdate(
    { slug: SEED_ORGANIZATION.slug },
    { $set: { name: SEED_ORGANIZATION.name } },
    { upsert: true, returnDocument: 'after' },
  ).orFail();

  for (const { countryCode, ...details } of MARKET_DEFINITIONS) {
    await Market.updateOne(
      { organizationId: organization._id, countryCode },
      { $set: details, $setOnInsert: { isEnabled: false } },
      { upsert: true, runValidators: true },
    );
  }

  for (const [index, [slug, name, nameAr]] of STARTER_CATEGORIES.entries()) {
    await Category.updateOne(
      { organizationId: organization._id, slug },
      {
        $setOnInsert: {
          organizationId: organization._id,
          slug,
          name,
          nameAr,
          sortOrder: index,
          isActive: true,
        },
      },
      { upsert: true },
    );
  }
  // Rates are set by the group admin; until then nothing is taxed.
  for (const [code, name] of [
    ['standard', 'Standard'],
    ['zero-rated', 'Zero-rated'],
  ] as const) {
    await TaxCategory.updateOne(
      { organizationId: organization._id, code },
      { $setOnInsert: { organizationId: organization._id, code, name } },
      { upsert: true },
    );
  }
}
