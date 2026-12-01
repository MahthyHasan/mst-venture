'use client';

import type { Coordinates, CountryCode, Place } from '@mst/contracts';
import { Alert, Icon, Spinner, TextField, type SessionClient } from '@mst/ui';
import { useEffect, useState } from 'react';

/** A link that shows the point on a public map. */
export const mapLink = ({ lat, lng }: Coordinates) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;

/**
 * Finds where an address is. The shopper types a town or district, picks a
 * match, and the address gets its coordinates. The same search works with any
 * maps provider behind the API.
 */
export function PlacePicker({
  client,
  country,
  value,
  onChange,
}: {
  client: SessionClient;
  country: CountryCode;
  value: Coordinates | undefined;
  onChange: (point: Coordinates | undefined) => void;
}) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<Place[]>();
  const [chosen, setChosen] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Searches a moment after typing stops, and ignores answers that arrive late.
  useEffect(() => {
    const term = text.trim();
    if (term.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      setBusy(true);
      client.api
        .places(country, term)
        .then((result) => {
          if (current) {
            setFound(result.places);
            setError(undefined);
          }
        })
        .catch(() => {
          if (current) setError('The search is not available. Try again.');
        })
        .finally(() => {
          if (current) setBusy(false);
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text, country, client]);

  if (value) {
    return (
      <div className="flex flex-col gap-2 rounded-xl border border-border bg-primary-soft p-3">
        <p className="flex items-center gap-2 font-medium">
          {Icon.pin({ className: 'text-primary' })}
          {chosen ?? 'Location set'}
        </p>
        <p className="text-sm text-muted">
          <bdi dir="ltr">
            {value.lat.toFixed(4)}, {value.lng.toFixed(4)}
          </bdi>
          {' · '}
          <a
            href={mapLink(value)}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline"
          >
            View on the map
          </a>
        </p>
        <div>
          <button
            type="button"
            onClick={() => {
              onChange(undefined);
              setChosen(undefined);
              setFound(undefined);
              setText('');
            }}
            className="text-sm text-primary underline"
          >
            Change the location
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <TextField
        label="Find the location"
        hint="Type your town or district, then choose it from the list"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim().length < 2) setFound(undefined);
        }}
      />
      {busy ? <Spinner label="Searching" /> : null}
      {error ? <Alert tone="error" title={error} /> : null}
      {found && text.trim().length >= 2 ? (
        found.length === 0 ? (
          <p className="text-sm text-muted">
            No place found. Try another name.
          </p>
        ) : (
          <ul
            aria-label="Places found"
            className="overflow-hidden rounded-xl border border-border"
          >
            {found.map((place) => (
              <li
                key={place.id}
                className="border-b border-border last:border-b-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setChosen(place.label);
                    onChange({ lat: place.lat, lng: place.lng });
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-start hover:bg-primary-soft"
                >
                  {Icon.pin({
                    width: 18,
                    height: 18,
                    className: 'text-primary',
                  })}
                  {place.label}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
