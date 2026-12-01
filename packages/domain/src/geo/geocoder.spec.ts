import { isInsideCountry } from '@mst/contracts';
import { describe, expect, it } from 'vitest';
import { GazetteerGeocoder } from './geocoder.js';

describe('places search', () => {
  const geocoder = new GazetteerGeocoder();

  it('finds Sri Lankan places by name, best match first', async () => {
    const places = await geocoder.search('LK', 'col');
    expect(places[0]?.label).toBe('Colombo');
    expect(places.every((p) => isInsideCountry('LK', p))).toBe(true);
  });

  it('finds Qatari places, also by their Arabic name', async () => {
    expect((await geocoder.search('QA', 'lusail'))[0]?.label).toBe('Lusail');
    expect((await geocoder.search('QA', 'الدوحة'))[0]?.label).toBe('Doha');
  });

  it('never returns a place of the other country', async () => {
    expect(await geocoder.search('QA', 'Colombo')).toEqual([]);
    expect(await geocoder.search('LK', 'Doha')).toEqual([]);
  });

  it('answers nothing for a very short or empty search', async () => {
    expect(await geocoder.search('LK', '')).toEqual([]);
    expect(await geocoder.search('LK', 'c')).toEqual([]);
  });

  it('limits the number of results', async () => {
    expect((await geocoder.search('LK', 'a', 3)).length).toBeLessThanOrEqual(3);
    expect(await geocoder.search('LK', 'ko', 2)).toHaveLength(2);
  });
});
