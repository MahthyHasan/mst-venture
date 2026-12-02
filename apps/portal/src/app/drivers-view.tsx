'use client';

import type {
  CountryCode,
  DispatchBoard,
  DriverView,
  User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatTime,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';
const KINDS = ['bike', 'car', 'van', 'truck'] as const;
const VEHICLE_STATUS = ['active', 'maintenance', 'retired'] as const;

/** Drivers, their vehicles and shifts, for the countries you manage. */
export function DriversView({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const board = useLoad(
    `drivers-board-${user.id}`,
    () => client.call((api) => api.deliveryBoard()),
    15_000,
  );
  const { busy, error, run } = useAction();
  if (!board.data) {
    return board.error ? (
      <Alert tone="error" title={board.error} />
    ) : (
      <Spinner label="Loading drivers" />
    );
  }
  const data: DispatchBoard = board.data;
  const inScope = <T extends { countryCode: CountryCode }>(list: T[]) =>
    list.filter((x) => scope === 'all' || x.countryCode === scope);
  const drivers = inScope(data.drivers);
  const vehicles = inScope(data.vehicles);
  const shifts = inScope(data.shifts);
  const act = (request: Parameters<SessionClient['call']>[0]) =>
    run(async () => {
      await client.call(request);
      board.reload();
    });
  const nameOf = (id: string) =>
    data.drivers.find((d) => d.userId === id)?.name ?? 'Driver';
  const countries = [...new Set(data.drivers.map((d) => d.countryCode))];

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert tone="error" title={error} /> : null}

      <section className="flex flex-col gap-2" aria-label="Drivers">
        <h2 className="text-lg font-semibold">Drivers</h2>
        {drivers.length === 0 ? (
          <EmptyState title="No drivers">
            Invite drivers in Team, then add their phone number here.
          </EmptyState>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {drivers.map((driver) => (
              <DriverRow
                key={`${driver.userId}-${driver.countryCode}`}
                driver={driver}
                vehicles={vehicles.filter(
                  (v) => v.countryCode === driver.countryCode,
                )}
                busy={busy}
                act={act}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Shifts">
        <h2 className="text-lg font-semibold">Shifts</h2>
        <PlanShift
          drivers={drivers}
          vehicles={vehicles}
          busy={busy}
          act={act}
        />
        {shifts.length === 0 ? (
          <p className="text-sm text-muted">No shifts planned or running.</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {shifts.map((shift) => (
              <li
                key={shift.id}
                className="flex flex-wrap items-center gap-3 border-b border-border p-3 last:border-b-0"
              >
                <span className="min-w-40 font-medium">
                  {nameOf(shift.driverUserId)}
                </span>
                <Badge>{COUNTRY_NAMES[shift.countryCode]}</Badge>
                <Badge tone={shift.status === 'active' ? 'success' : 'neutral'}>
                  {shift.status === 'active' ? 'Running' : 'Planned'}
                </Badge>
                <span className="flex-1 text-sm text-muted">
                  {formatTime(shift.startsAt, tz(shift.countryCode))} to{' '}
                  {formatTime(shift.endsAt, tz(shift.countryCode))}
                </span>
                {shift.status === 'scheduled' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void act((api) => api.cancelShift(shift.id))}
                  >
                    Cancel shift
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void act((api) => api.endShiftForDriver(shift.id))
                    }
                  >
                    End shift
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Vehicles">
        <h2 className="text-lg font-semibold">Vehicles</h2>
        <AddVehicle countries={countries} busy={busy} act={act} />
        {vehicles.length === 0 ? (
          <p className="text-sm text-muted">No vehicles yet.</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {vehicles.map((vehicle) => (
              <li
                key={vehicle.id}
                className="flex flex-wrap items-center gap-3 border-b border-border p-3 last:border-b-0"
              >
                <span className="min-w-32 font-semibold">
                  <bdi dir="ltr">{vehicle.plate}</bdi>
                </span>
                <Badge>{COUNTRY_NAMES[vehicle.countryCode]}</Badge>
                <span className="flex-1 text-sm text-muted">
                  {vehicle.kind}
                  {vehicle.capacityKg ? ` · ${vehicle.capacityKg} kg` : ''}
                </span>
                <label className="flex items-center gap-2 text-sm">
                  Status
                  <select
                    className={select}
                    disabled={busy}
                    value={vehicle.status}
                    onChange={(event) =>
                      void act((api) =>
                        api.updateVehicle(vehicle.id, {
                          status: event.target
                            .value as (typeof VEHICLE_STATUS)[number],
                        }),
                      )
                    }
                  >
                    {VEHICLE_STATUS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const tz = (country: CountryCode) =>
  country === 'LK' ? 'Asia/Colombo' : 'Asia/Qatar';

function DriverRow({
  driver,
  vehicles,
  busy,
  act,
}: {
  driver: DriverView;
  vehicles: DispatchBoard['vehicles'];
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(driver.phone ?? '');
  const [vehicleId, setVehicleId] = useState(driver.vehicle?.id ?? '');
  const [available, setAvailable] = useState(
    driver.availability === 'available',
  );
  const [reason, setReason] = useState(driver.unavailableReason ?? '');
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-48 font-semibold">{driver.name}</span>
        <Badge>{COUNTRY_NAMES[driver.countryCode]}</Badge>
        <Badge tone={driver.assignable ? 'success' : 'warning'}>
          {driver.assignable ? 'Can take jobs' : 'Cannot take jobs'}
        </Badge>
        <span className="flex-1 text-sm text-muted">
          {driver.phone ? <bdi dir="ltr">{driver.phone}</bdi> : 'No phone yet'}
          {' · '}
          {driver.vehicle
            ? `${driver.vehicle.kind} ${driver.vehicle.plate}`
            : 'no vehicle'}
          {' · '}
          {driver.onShift ? 'on shift' : 'off shift'}
          {' · '}
          {driver.openJobs} open {driver.openJobs === 1 ? 'job' : 'jobs'}
          {driver.whyNot ? ` · ${driver.whyNot}` : ''}
        </span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? 'Close' : 'Edit details'}
        </Button>
      </div>
      {editing ? (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl bg-surface-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void act((api) =>
              api.saveDriverProfile(driver.userId, {
                countryCode: driver.countryCode,
                phone: phone.trim(),
                vehicleId: vehicleId || null,
                availability: available ? 'available' : 'unavailable',
                ...(!available &&
                  reason.trim() && {
                    unavailableReason: reason.trim(),
                  }),
              }),
            ).then(() => setEditing(false));
          }}
        >
          <TextField
            label="Phone"
            type="tel"
            required
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Vehicle
            <select
              className={select}
              value={vehicleId}
              onChange={(event) => setVehicleId(event.target.value)}
            >
              <option value="">None</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.kind} {v.plate}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={available}
              onChange={(event) => setAvailable(event.target.checked)}
            />
            Available for jobs
          </label>
          {!available ? (
            <TextField
              label="Why not"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          ) : null}
          <Button type="submit" size="sm" disabled={busy}>
            Save
          </Button>
        </form>
      ) : null}
    </li>
  );
}

/** Local date and time of a form field, as the time zone of the country gives it. */
function toIso(local: string, country: CountryCode): string {
  // The field has no zone; use the country's fixed offset (neither observes summer time).
  const offset = country === 'LK' ? '+05:30' : '+03:00';
  return new Date(`${local}:00${offset}`).toISOString();
}

function PlanShift({
  drivers,
  vehicles,
  busy,
  act,
}: {
  drivers: DriverView[];
  vehicles: DispatchBoard['vehicles'];
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => Promise<unknown>;
}) {
  const [key, setKey] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const driver = drivers.find((d) => `${d.userId}:${d.countryCode}` === key);
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!driver) return;
          void act((api) =>
            api.createShift({
              driverUserId: driver.userId,
              countryCode: driver.countryCode,
              startsAt: toIso(startsAt, driver.countryCode),
              endsAt: toIso(endsAt, driver.countryCode),
              ...(vehicleId && { vehicleId }),
            }),
          ).then(() => {
            setStartsAt('');
            setEndsAt('');
          });
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Driver
          <select
            className={select}
            required
            value={key}
            onChange={(event) => setKey(event.target.value)}
          >
            <option value="">Choose a driver</option>
            {drivers.map((d) => (
              <option
                key={`${d.userId}:${d.countryCode}`}
                value={`${d.userId}:${d.countryCode}`}
              >
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <TextField
          label="Starts"
          type="datetime-local"
          required
          value={startsAt}
          onChange={(event) => setStartsAt(event.target.value)}
        />
        <TextField
          label="Ends"
          type="datetime-local"
          required
          hint="At most 16 hours, in the country’s time"
          value={endsAt}
          onChange={(event) => setEndsAt(event.target.value)}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Vehicle (optional)
          <select
            className={select}
            value={vehicleId}
            onChange={(event) => setVehicleId(event.target.value)}
          >
            <option value="">Driver’s own</option>
            {vehicles
              .filter((v) => !driver || v.countryCode === driver.countryCode)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.kind} {v.plate}
                </option>
              ))}
          </select>
        </label>
        <Button type="submit" disabled={busy || !driver}>
          Plan shift
        </Button>
      </form>
    </Card>
  );
}

function AddVehicle({
  countries,
  busy,
  act,
}: {
  countries: CountryCode[];
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => Promise<unknown>;
}) {
  const [country, setCountry] = useState<CountryCode>(countries[0] ?? 'LK');
  const [plate, setPlate] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('bike');
  const [capacity, setCapacity] = useState('');
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const kg = Number(capacity);
          void act((api) =>
            api.createVehicle({
              countryCode: country,
              plate: plate.trim(),
              kind,
              ...(capacity && Number.isFinite(kg) && { capacityKg: kg }),
            }),
          ).then(() => {
            setPlate('');
            setCapacity('');
          });
        }}
      >
        {countries.length > 1 ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Country
            <select
              className={select}
              value={country}
              onChange={(event) =>
                setCountry(event.target.value as CountryCode)
              }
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
          label="Number plate"
          required
          value={plate}
          onChange={(event) => setPlate(event.target.value)}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Kind
          <select
            className={select}
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as (typeof KINDS)[number])
            }
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <TextField
          label="Capacity (kg, optional)"
          inputMode="decimal"
          value={capacity}
          onChange={(event) => setCapacity(event.target.value)}
        />
        <Button type="submit" disabled={busy || plate.trim().length < 2}>
          Add vehicle
        </Button>
      </form>
    </Card>
  );
}
