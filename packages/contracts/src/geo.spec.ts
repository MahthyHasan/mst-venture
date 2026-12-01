import { describe, expect, it } from 'vitest';
import { addressInputSchema } from './account.js';
import {
  contextRequestSchema,
  isInsideCountry,
  slotScheduleSchema,
  zoneInputSchema,
} from './geo.js';

const colombo = { lat: 6.9271, lng: 79.8612 };
const doha = { lat: 25.2854, lng: 51.531 };

const lk = {
  label: 'Home',
  recipientName: 'Amma',
  recipientPhone: '+94771234567',
  countryCode: 'LK',
  areaCode: 'colombo',
  line: '12 Temple Road',
  coordinates: colombo,
};
const qa = {
  label: 'Home',
  recipientName: 'Hassan',
  recipientPhone: '+97455123456',
  countryCode: 'QA',
  areaCode: 'doha',
  line: 'Building 12, Street 345, Zone 56',
  zone: '56',
  street: '345',
  building: '12',
  coordinates: doha,
};

const problems = (value: unknown) => {
  const result = addressInputSchema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((i) => i.path.join('.') || '(form)');
};

describe('address formats', () => {
  it('accepts a Sri Lankan address, with or without a postal code', () => {
    expect(problems(lk)).toEqual([]);
    expect(problems({ ...lk, postalCode: '00700' })).toEqual([]);
  });

  it('refuses a Sri Lankan postal code that is not 5 digits', () => {
    for (const postalCode of ['700', '007000', 'AB123']) {
      expect(problems({ ...lk, postalCode })).toEqual(['postalCode']);
    }
  });

  it('keeps Qatar-only parts off Sri Lankan addresses', () => {
    expect(problems({ ...lk, zone: '56' })).toEqual(['zone']);
    expect(problems({ ...lk, building: '12' })).toEqual(['building']);
  });

  it('accepts a Qatar national address, with or without street and unit', () => {
    expect(problems(qa)).toEqual([]);
    expect(problems({ ...qa, street: undefined, unit: '4B' })).toEqual([]);
  });

  it('needs a zone and a building for Qatar', () => {
    expect(problems({ ...qa, zone: undefined })).toEqual(['zone']);
    expect(problems({ ...qa, building: undefined })).toEqual(['building']);
  });

  it('keeps the Qatar zone between 1 and 90, and numbers numeric', () => {
    for (const zone of ['0', '91', '5a', '123']) {
      expect(problems({ ...qa, zone })).toEqual(['zone']);
    }
    expect(problems({ ...qa, building: '12345' })).toEqual(['building']);
    expect(problems({ ...qa, street: 'Main' })).toEqual(['street']);
  });

  it('gives Qatar no postal code', () => {
    expect(problems({ ...qa, postalCode: '12345' })).toEqual(['postalCode']);
  });

  it('needs a location, inside the country of the address', () => {
    const { coordinates: _none, ...without } = lk;
    expect(problems(without)).toEqual(['coordinates']);
    // A pin in Qatar on a Sri Lankan address, and the other way round.
    expect(problems({ ...lk, coordinates: doha })).toEqual(['coordinates']);
    expect(problems({ ...qa, coordinates: colombo })).toEqual(['coordinates']);
    // A pin in the sea off Sri Lanka.
    expect(problems({ ...lk, coordinates: { lat: 3, lng: 79.8 } })).toEqual([
      'coordinates',
    ]);
  });

  it('refuses unknown fields', () => {
    expect(problems({ ...lk, userId: 'x' })).toEqual(['(form)']);
  });
});

describe('country boxes', () => {
  it('place each country’s cities in their own country only', () => {
    expect(isInsideCountry('LK', colombo)).toBe(true);
    expect(isInsideCountry('QA', colombo)).toBe(false);
    expect(isInsideCountry('QA', doha)).toBe(true);
    expect(isInsideCountry('LK', doha)).toBe(false);
  });
});

const ring = (points: [number, number][]) => [[...points, points[0]!]];
const box = [
  [79.8, 6.8],
  [79.95, 6.8],
  [79.95, 7.0],
  [79.8, 7.0],
] as [number, number][];
const zone = {
  countryCode: 'LK',
  code: 'colombo',
  name: 'Colombo',
  polygon: { type: 'Polygon', coordinates: ring(box) },
  feeRule: { baseFee: 35_000 },
};

describe('delivery zones', () => {
  it('accepts a closed outline inside the country', () => {
    expect(zoneInputSchema.safeParse(zone).success).toBe(true);
  });

  it('refuses an outline that is not closed', () => {
    const open = { ...zone.polygon, coordinates: [box] };
    expect(zoneInputSchema.safeParse({ ...zone, polygon: open }).success).toBe(
      false,
    );
  });

  it('refuses an outline outside the country, or with too few points', () => {
    const elsewhere = ring([
      [51.4, 25.2],
      [51.6, 25.2],
      [51.6, 25.4],
    ]);
    expect(
      zoneInputSchema.safeParse({
        ...zone,
        polygon: { type: 'Polygon', coordinates: elsewhere },
      }).success,
    ).toBe(false);
    const line = [
      [
        [79.8, 6.8],
        [79.9, 6.9],
        [79.8, 6.8],
      ],
    ];
    expect(
      zoneInputSchema.safeParse({
        ...zone,
        polygon: { type: 'Polygon', coordinates: line },
      }).success,
    ).toBe(false);
  });

  it('refuses a hole, a negative fee and unknown fields', () => {
    const [outer] = ring(box);
    const holed = { type: 'Polygon', coordinates: [outer, outer] };
    expect(zoneInputSchema.safeParse({ ...zone, polygon: holed }).success).toBe(
      false,
    );
    expect(
      zoneInputSchema.safeParse({ ...zone, feeRule: { baseFee: -1 } }).success,
    ).toBe(false);
    expect(zoneInputSchema.safeParse({ ...zone, extra: 1 }).success).toBe(
      false,
    );
  });

  it('checks delivery slots', () => {
    const slot = {
      label: 'Morning',
      days: [1, 2],
      start: '09:00',
      end: '13:00',
      capacity: 10,
      cutoffMinutes: 60,
    };
    expect(slotScheduleSchema.safeParse(slot).success).toBe(true);
    for (const bad of [
      { ...slot, end: '08:00' },
      { ...slot, start: '9:00' },
      { ...slot, days: [1, 1] },
      { ...slot, days: [7] },
      { ...slot, capacity: 0 },
      { ...slot, days: [] },
    ]) {
      expect(slotScheduleSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('shopping context request', () => {
  it('needs a location, or a country and an area', () => {
    expect(contextRequestSchema.safeParse({ location: colombo }).success).toBe(
      true,
    );
    expect(
      contextRequestSchema.safeParse({ countryCode: 'LK', areaCode: 'colombo' })
        .success,
    ).toBe(true);
    expect(contextRequestSchema.safeParse({}).success).toBe(false);
    expect(contextRequestSchema.safeParse({ countryCode: 'LK' }).success).toBe(
      false,
    );
  });

  it('does not accept a currency or time zone from the caller', () => {
    expect(
      contextRequestSchema.safeParse({ location: colombo, currency: 'QAR' })
        .success,
    ).toBe(false);
    expect(
      contextRequestSchema.safeParse({ location: colombo, timeZone: 'UTC' })
        .success,
    ).toBe(false);
  });
});
