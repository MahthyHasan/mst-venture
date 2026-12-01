'use client';

import type { AddressInput, CountryCode } from '@mst/contracts';
import { TextField } from '@mst/ui';

/** The parts of an address as typed in a form: all text, coordinates optional. */
export interface AddressParts {
  postalCode: string;
  zone: string;
  street: string;
  building: string;
  unit: string;
}

export const emptyParts: AddressParts = {
  postalCode: '',
  zone: '',
  street: '',
  building: '',
  unit: '',
};

/** Only the parts that apply, and none that are empty. */
export function partsToInput(
  country: CountryCode,
  parts: AddressParts,
): Partial<AddressInput> {
  const keep = (value: string) => (value.trim() ? value.trim() : undefined);
  return country === 'LK'
    ? { postalCode: keep(parts.postalCode) }
    : {
        zone: keep(parts.zone),
        street: keep(parts.street),
        building: keep(parts.building),
        unit: keep(parts.unit),
      };
}

/** A single line for the driver, made from the national address of Qatar. */
export function composeLine(country: CountryCode, parts: AddressParts) {
  if (country !== 'QA') return '';
  return [
    parts.unit && `Unit ${parts.unit}`,
    parts.building && `Building ${parts.building}`,
    parts.street && `Street ${parts.street}`,
    parts.zone && `Zone ${parts.zone}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The fields that differ by country: a postal code, or Qatar's national address. */
export function CountryAddressFields({
  country,
  parts,
  onChange,
}: {
  country: CountryCode;
  parts: AddressParts;
  onChange: (next: AddressParts) => void;
}) {
  const set = (key: keyof AddressParts) => (e: { target: { value: string } }) =>
    onChange({ ...parts, [key]: e.target.value });

  if (country === 'LK') {
    return (
      <TextField
        label="Postal code (optional)"
        inputMode="numeric"
        maxLength={5}
        hint="5 digits"
        value={parts.postalCode}
        onChange={set('postalCode')}
      />
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField
        label="Zone"
        inputMode="numeric"
        maxLength={2}
        required
        hint="1 to 90, from your national address"
        value={parts.zone}
        onChange={set('zone')}
      />
      <TextField
        label="Street (optional)"
        inputMode="numeric"
        maxLength={4}
        value={parts.street}
        onChange={set('street')}
      />
      <TextField
        label="Building"
        inputMode="numeric"
        maxLength={4}
        required
        value={parts.building}
        onChange={set('building')}
      />
      <TextField
        label="Unit (optional)"
        maxLength={10}
        value={parts.unit}
        onChange={set('unit')}
      />
    </div>
  );
}
