import { isInsideCountry, type CountryCode, type Place } from '@mst/contracts';

/**
 * Finds places by name. A maps provider (Google, Mapbox and others) implements
 * this later; nothing else in the system depends on which one is used.
 */
export interface Geocoder {
  search(country: CountryCode, query: string, limit?: number): Promise<Place[]>;
}

interface Entry {
  name: string;
  nameAr?: string;
  lat: number;
  lng: number;
}

// Approximate centre points of well-known towns and districts. This stand-in
// works offline; a real provider finds streets and buildings too.
const GAZETTEER: Record<CountryCode, readonly Entry[]> = {
  LK: [
    { name: 'Colombo', nameAr: 'كولومبو', lat: 6.9271, lng: 79.8612 },
    { name: 'Colombo 3 (Kollupitiya)', lat: 6.9147, lng: 79.8517 },
    { name: 'Colombo 7 (Cinnamon Gardens)', lat: 6.9073, lng: 79.8647 },
    { name: 'Dehiwala', lat: 6.8518, lng: 79.8651 },
    { name: 'Mount Lavinia', lat: 6.8389, lng: 79.8637 },
    { name: 'Nugegoda', lat: 6.8649, lng: 79.8997 },
    { name: 'Maharagama', lat: 6.848, lng: 79.9265 },
    { name: 'Rajagiriya', lat: 6.9108, lng: 79.8895 },
    { name: 'Battaramulla', lat: 6.9, lng: 79.9183 },
    { name: 'Kotte', lat: 6.8905, lng: 79.9028 },
    { name: 'Moratuwa', lat: 6.7731, lng: 79.8816 },
    { name: 'Negombo', lat: 7.2008, lng: 79.8737 },
    { name: 'Gampaha', lat: 7.0917, lng: 79.9999 },
    { name: 'Kandy', nameAr: 'كاندي', lat: 7.2906, lng: 80.6337 },
    { name: 'Galle', nameAr: 'غالي', lat: 6.0535, lng: 80.221 },
    { name: 'Matara', lat: 5.9549, lng: 80.555 },
    { name: 'Kurunegala', lat: 7.4863, lng: 80.3647 },
    { name: 'Anuradhapura', lat: 8.3114, lng: 80.4037 },
    { name: 'Jaffna', lat: 9.6615, lng: 80.0255 },
    { name: 'Trincomalee', lat: 8.5874, lng: 81.2152 },
    { name: 'Batticaloa', lat: 7.7102, lng: 81.6924 },
    { name: 'Ratnapura', lat: 6.6828, lng: 80.3992 },
    { name: 'Badulla', lat: 6.9934, lng: 81.055 },
    { name: 'Nuwara Eliya', lat: 6.9497, lng: 80.7891 },
  ],
  QA: [
    { name: 'Doha', nameAr: 'الدوحة', lat: 25.2854, lng: 51.531 },
    { name: 'West Bay', nameAr: 'الخليج الغربي', lat: 25.3231, lng: 51.529 },
    { name: 'The Pearl-Qatar', nameAr: 'اللؤلؤة', lat: 25.3718, lng: 51.5498 },
    { name: 'Msheireb', nameAr: 'مشيرب', lat: 25.2867, lng: 51.5247 },
    { name: 'Al Sadd', nameAr: 'السد', lat: 25.2823, lng: 51.5062 },
    { name: 'Al Waab', nameAr: 'الوعب', lat: 25.2579, lng: 51.4408 },
    { name: 'Aspire Zone', nameAr: 'أسباير', lat: 25.2625, lng: 51.4479 },
    { name: 'Lusail', nameAr: 'لوسيل', lat: 25.42, lng: 51.49 },
    { name: 'Al Wakrah', nameAr: 'الوكرة', lat: 25.1715, lng: 51.6034 },
    { name: 'Al Rayyan', nameAr: 'الريان', lat: 25.2919, lng: 51.4244 },
    { name: 'Umm Salal', nameAr: 'أم صلال', lat: 25.4083, lng: 51.4046 },
    { name: 'Al Khor', nameAr: 'الخور', lat: 25.6804, lng: 51.5058 },
    { name: 'Al Gharafa', nameAr: 'الغرافة', lat: 25.3298, lng: 51.4372 },
    {
      name: 'Madinat Khalifa',
      nameAr: 'مدينة خليفة',
      lat: 25.3202,
      lng: 51.4785,
    },
  ],
};

/** A search through the built-in list of towns and districts. */
export class GazetteerGeocoder implements Geocoder {
  search(country: CountryCode, query: string, limit = 8): Promise<Place[]> {
    const term = query.trim().toLowerCase();
    if (term.length < 2) return Promise.resolve([]);

    const found = GAZETTEER[country]
      .filter((e) => `${e.name} ${e.nameAr ?? ''}`.toLowerCase().includes(term))
      // Names that start with the search come first.
      .sort(
        (a, b) =>
          Number(b.name.toLowerCase().startsWith(term)) -
            Number(a.name.toLowerCase().startsWith(term)) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, limit)
      // A provider's answer is never trusted blindly: keep only real places
      // of this country.
      .filter((e) => isInsideCountry(country, e))
      .map((e): Place => ({
        id: `${country}:${e.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        label: e.name,
        ...(e.nameAr && { labelAr: e.nameAr }),
        lat: e.lat,
        lng: e.lng,
      }));
    return Promise.resolve(found);
  }
}
