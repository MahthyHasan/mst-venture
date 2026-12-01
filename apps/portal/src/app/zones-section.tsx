'use client';

import type {
  CountryCode,
  CurrencyCode,
  SlotSchedule,
  Warehouse,
  Zone,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  formatMoney,
  moneyInput,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES } from './portal-shared';

const CURRENCY: Record<CountryCode, CurrencyCode> = { LK: 'LKR', QA: 'QAR' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

/** "6.9, 79.8" lines to a closed outline, or a message about what is wrong. */
function parseOutline(text: string) {
  const points: [number, number][] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const match = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(
      line,
    );
    if (!match)
      return { error: `"${line.trim()}" is not a latitude and a longitude.` };
    // The API wants longitude first.
    points.push([Number(match[2]), Number(match[1])]);
  }
  if (points.length < 3) return { error: 'Give at least 3 points.' };
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const closed =
    first[0] === last[0] && first[1] === last[1] ? points : [...points, first];
  return { polygon: { type: 'Polygon' as const, coordinates: [closed] } };
}

const outlineText = (zone: Zone) =>
  zone.polygon.coordinates[0]!.slice(0, -1)
    .map(([lng, lat]) => `${lat}, ${lng}`)
    .join('\n');

const newSlot = (): SlotSchedule => ({
  label: 'Morning',
  days: [0, 1, 2, 3, 4, 5, 6],
  start: '09:00',
  end: '13:00',
  capacity: 20,
  cutoffMinutes: 120,
});

function SlotsEditor({
  slots,
  onChange,
}: {
  slots: SlotSchedule[];
  onChange: (next: SlotSchedule[]) => void;
}) {
  const set = (index: number, patch: Partial<SlotSchedule>) =>
    onChange(slots.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-semibold">Delivery slots</h3>
      <p className="text-sm text-muted">
        Times are in the country’s own time. Orders close for a slot the given
        number of minutes before it starts.
      </p>
      {slots.map((slot, index) => (
        <div
          key={index}
          className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-4"
        >
          <TextField
            label="Name"
            value={slot.label}
            onChange={(e) => set(index, { label: e.target.value })}
          />
          <TextField
            label="From"
            value={slot.start}
            placeholder="09:00"
            onChange={(e) => set(index, { start: e.target.value })}
          />
          <TextField
            label="To"
            value={slot.end}
            placeholder="13:00"
            onChange={(e) => set(index, { end: e.target.value })}
          />
          <TextField
            label="Orders it can take"
            inputMode="numeric"
            value={String(slot.capacity)}
            onChange={(e) =>
              set(index, { capacity: Number(e.target.value) || 0 })
            }
          />
          <TextField
            label="Closes (minutes before)"
            inputMode="numeric"
            value={String(slot.cutoffMinutes)}
            onChange={(e) =>
              set(index, { cutoffMinutes: Number(e.target.value) || 0 })
            }
          />
          <fieldset className="flex flex-wrap items-center gap-2 sm:col-span-3">
            <legend className="sr-only">Days</legend>
            {DAYS.map((name, day) => (
              <label key={name} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={slot.days.includes(day)}
                  onChange={(e) =>
                    set(index, {
                      days: e.target.checked
                        ? [...slot.days, day].toSorted((a, b) => a - b)
                        : slot.days.filter((d) => d !== day),
                    })
                  }
                />
                {name}
              </label>
            ))}
            <button
              type="button"
              onClick={() => onChange(slots.filter((_, i) => i !== index))}
              className="ms-auto text-sm text-danger underline"
            >
              Remove slot
            </button>
          </fieldset>
        </div>
      ))}
      <div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange([...slots, newSlot()])}
        >
          Add a slot
        </Button>
      </div>
    </div>
  );
}

/** Adds a zone, or changes one. */
function ZoneForm({
  client,
  zone,
  countries,
  warehouses,
  done,
}: {
  client: SessionClient;
  zone?: Zone;
  countries: CountryCode[];
  warehouses: Warehouse[];
  done: () => void;
}) {
  const [country, setCountry] = useState<CountryCode>(
    zone?.countryCode ?? countries[0] ?? 'LK',
  );
  const [name, setName] = useState(zone?.name ?? '');
  const [code, setCode] = useState(zone?.code ?? '');
  const [outline, setOutline] = useState(zone ? outlineText(zone) : '');
  const [fee, setFee] = useState(zone ? moneyInput(zone.feeRule.baseFee) : '');
  const [freeOver, setFreeOver] = useState(
    zone?.feeRule.freeOverSubtotal !== undefined
      ? moneyInput(zone.feeRule.freeOverSubtotal)
      : '',
  );
  const [warehouseId, setWarehouseId] = useState(zone?.warehouseId ?? '');
  const [slots, setSlots] = useState<SlotSchedule[]>(zone?.slots ?? []);
  const { busy, error, run } = useAction();
  const [problem, setProblem] = useState<string>();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setProblem(undefined);
        const parsed = parseOutline(outline);
        if ('error' in parsed) return setProblem(parsed.error);
        const baseFee = fee === '0' || fee === '0.00' ? 0 : parseMoney(fee);
        if (baseFee === undefined)
          return setProblem('Enter the delivery fee, such as 350.00');
        const free = freeOver.trim() ? parseMoney(freeOver) : undefined;
        if (freeOver.trim() && free === undefined) {
          return setProblem('Enter the free-delivery amount, such as 10000.00');
        }
        const feeRule = {
          baseFee,
          ...(free !== undefined && { freeOverSubtotal: free }),
        };
        void run(async () => {
          if (zone) {
            await client.call((api) =>
              api.updateZone(zone.id, {
                name,
                polygon: parsed.polygon,
                feeRule,
                slots,
                warehouseId: warehouseId || null,
              }),
            );
          } else {
            await client.call((api) =>
              api.createZone({
                countryCode: country,
                code,
                name,
                polygon: parsed.polygon,
                feeRule,
                slots,
                ...(warehouseId && { warehouseId }),
                isEnabled: true,
              }),
            );
          }
          done();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {!zone && countries.length > 1 ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Country
            <select
              className={select}
              value={country}
              onChange={(e) => {
                setCountry(e.target.value as CountryCode);
                setWarehouseId('');
              }}
            >
              {countries.map((c) => (
                <option key={c} value={c}>
                  {COUNTRY_NAMES[c]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <TextField
          label="Name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {!zone ? (
          <TextField
            label="Short code"
            required
            dir="ltr"
            hint="Letters, digits and dashes"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        ) : null}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Delivered from
          <select
            className={select}
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
          >
            <option value="">No warehouse chosen</option>
            {warehouses
              .filter((w) => w.countryCode === (zone?.countryCode ?? country))
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
          </select>
        </label>
        <TextField
          label={`Delivery fee (${CURRENCY[zone?.countryCode ?? country]})`}
          inputMode="decimal"
          required
          value={fee}
          onChange={(e) => setFee(e.target.value)}
        />
        <TextField
          label="Free delivery from (optional)"
          inputMode="decimal"
          hint="Items total at which delivery costs nothing"
          value={freeOver}
          onChange={(e) => setFreeOver(e.target.value)}
        />
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Outline of the zone
        <textarea
          rows={6}
          dir="ltr"
          required
          spellCheck={false}
          className="rounded-xl border border-border bg-surface p-3 font-mono text-sm"
          placeholder={'6.80, 79.80\n6.80, 79.95\n7.00, 79.95\n7.00, 79.80'}
          value={outline}
          onChange={(e) => setOutline(e.target.value)}
        />
        <span className="text-xs font-normal text-muted">
          One corner per line as latitude, longitude, going around the area. The
          outline closes by itself. A point on the edge counts as inside.
        </span>
      </label>
      <SlotsEditor slots={slots} onChange={setSlots} />
      {problem ? <Alert tone="error" title={problem} /> : null}
      {error ? <Alert tone="error" title={error} /> : null}
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? 'Saving' : zone ? 'Save the zone' : 'Add the zone'}
      </Button>
    </form>
  );
}

/** Delivery zones: where each warehouse delivers, the fee and the slots. */
export function ZonesSection({
  client,
  userId,
  countries,
  warehouses,
}: {
  client: SessionClient;
  userId: string;
  countries: CountryCode[];
  warehouses: Warehouse[];
}) {
  const zones = useLoad(`zones-${userId}`, () =>
    client.call((api) => api.zones()),
  );
  const [editing, setEditing] = useState<Zone | 'new'>();
  const { busy, error, run } = useAction();

  if (!zones.data) {
    return zones.error ? (
      <Alert tone="error" title={zones.error} />
    ) : (
      <Spinner label="Loading zones" />
    );
  }
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Delivery zones</h2>
        <Button size="sm" onClick={() => setEditing('new')}>
          Add a zone
        </Button>
      </div>
      <p className="text-sm text-muted">
        A shopper whose location is inside a zone pays that zone’s fee and
        chooses from its slots. Outside every zone, delivery is not offered to
        that location.
      </p>
      {zones.data.zones.length === 0 ? (
        <EmptyState title="No zones yet" />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {zones.data.zones.map((zone) => (
            <li
              key={zone.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <p className="font-medium">{zone.name}</p>
                <p className="text-sm text-muted">
                  {COUNTRY_NAMES[zone.countryCode]} ·{' '}
                  {formatMoney(
                    zone.feeRule.baseFee,
                    CURRENCY[zone.countryCode],
                  )}
                  {zone.feeRule.freeOverSubtotal !== undefined
                    ? `, free from ${formatMoney(zone.feeRule.freeOverSubtotal, CURRENCY[zone.countryCode])}`
                    : ''}{' '}
                  · {zone.slots.length}{' '}
                  {zone.slots.length === 1 ? 'slot' : 'slots'}
                  {zone.warehouseName ? ` · from ${zone.warehouseName}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={zone.isEnabled ? 'success' : 'neutral'}>
                  {zone.isEnabled ? 'Delivering' : 'Not delivering'}
                </Badge>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setEditing(zone)}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.call((api) =>
                        api.updateZone(zone.id, { isEnabled: !zone.isEnabled }),
                      );
                      zones.reload();
                    })
                  }
                >
                  {zone.isEnabled ? 'Stop' : 'Start'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? <Alert tone="error" title={error} /> : null}
      <Drawer
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        title={editing === 'new' ? 'Add a delivery zone' : 'Delivery zone'}
        side="center"
      >
        {editing ? (
          <ZoneForm
            key={editing === 'new' ? 'new' : editing.id}
            client={client}
            zone={editing === 'new' ? undefined : editing}
            countries={countries}
            warehouses={warehouses}
            done={() => {
              setEditing(undefined);
              zones.reload();
            }}
          />
        ) : null}
      </Drawer>
    </Card>
  );
}
