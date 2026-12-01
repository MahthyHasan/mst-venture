const objectId = { bsonType: 'objectId' };
const country = { enum: ['LK', 'QA'] };

const STARTER_CATEGORIES = [
  ['staples', 'Staples', 'المواد الأساسية'],
  ['dairy', 'Dairy', 'الألبان'],
  ['fresh', 'Fresh', 'الطازج'],
  ['drinks', 'Drinks', 'المشروبات'],
  ['household', 'Household', 'المنزلية'],
];

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('categories', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['organizationId', 'slug', 'name', 'sortOrder', 'isActive'],
        properties: {
          organizationId: objectId,
          slug: { bsonType: 'string', minLength: 2 },
          name: { bsonType: 'string', minLength: 1 },
          parentId: objectId,
          isActive: { bsonType: 'bool' },
        },
      },
    },
  });
  await db
    .collection('categories')
    .createIndex({ organizationId: 1, slug: 1 }, { unique: true });
  await db
    .collection('categories')
    .createIndex({ organizationId: 1, name: 1 }, { unique: true });

  await db.createCollection('brands', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['organizationId', 'slug', 'name', 'isActive'],
        properties: {
          organizationId: objectId,
          slug: { bsonType: 'string', minLength: 2 },
          name: { bsonType: 'string', minLength: 1 },
          isActive: { bsonType: 'bool' },
        },
      },
    },
  });
  await db
    .collection('brands')
    .createIndex({ organizationId: 1, slug: 1 }, { unique: true });
  await db
    .collection('brands')
    .createIndex({ organizationId: 1, name: 1 }, { unique: true });

  await db.createCollection('taxCategories', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['organizationId', 'code', 'name'],
        properties: {
          organizationId: objectId,
          code: { bsonType: 'string', minLength: 2 },
          name: { bsonType: 'string', minLength: 1 },
        },
      },
    },
  });
  await db
    .collection('taxCategories')
    .createIndex({ organizationId: 1, code: 1 }, { unique: true });

  await db.createCollection('taxRates', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'taxCategoryId',
          'rateBps',
          'mode',
        ],
        properties: {
          organizationId: objectId,
          countryCode: country,
          taxCategoryId: objectId,
          rateBps: { bsonType: ['int', 'long'], minimum: 0, maximum: 10000 },
          mode: { enum: ['inclusive', 'exclusive'] },
        },
      },
    },
  });
  await db
    .collection('taxRates')
    .createIndex(
      { organizationId: 1, countryCode: 1, taxCategoryId: 1 },
      { unique: true },
    );

  // Append-only history of every price.
  await db.createCollection('priceChanges', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'marketProductId',
          'productId',
          'price',
        ],
        properties: {
          organizationId: objectId,
          countryCode: country,
          marketProductId: objectId,
          productId: objectId,
          price: { bsonType: ['int', 'long'], minimum: 0 },
        },
      },
    },
  });
  await db
    .collection('priceChanges')
    .createIndex({ marketProductId: 1, createdAt: -1 });

  // Brings an existing database up to date: the starting categories, and the
  // price each product has today as the first entry of its history.
  const organization = await db.collection('organizations').findOne({});
  if (organization) {
    const now = new Date();
    for (const [index, [slug, name, nameAr]] of STARTER_CATEGORIES.entries()) {
      await db.collection('categories').updateOne(
        { organizationId: organization._id, slug },
        {
          $setOnInsert: {
            organizationId: organization._id,
            slug,
            name,
            nameAr,
            sortOrder: index,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
    }
    for (const code of ['standard', 'zero-rated']) {
      await db.collection('taxCategories').updateOne(
        { organizationId: organization._id, code },
        {
          $setOnInsert: {
            organizationId: organization._id,
            code,
            name: code === 'standard' ? 'Standard' : 'Zero-rated',
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
    }
    const markets = db.collection('marketProducts').find({});
    for await (const item of markets) {
      await db.collection('priceChanges').insertOne({
        organizationId: item.organizationId,
        countryCode: item.countryCode,
        marketProductId: item._id,
        productId: item.productId,
        price: item.price,
        reason: 'price when history began',
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'priceChanges',
    'taxRates',
    'taxCategories',
    'brands',
    'categories',
  ]) {
    await db.collection(name).drop();
  }
}
