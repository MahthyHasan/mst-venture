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
export async function seedDatabase(connection: Connection): Promise<void> {
  const { Organization, Market } = getModels(connection);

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
}
