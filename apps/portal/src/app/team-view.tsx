'use client';

import {
  ROLES,
  type CountryCode,
  type Role,
  type StaffMember,
  type User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES } from './portal-shared';

const ROLE_NAMES: Record<Role, string> = {
  super_admin: 'Group admin',
  country_admin: 'Country admin',
  order_manager: 'Order manager',
  warehouse_staff: 'Warehouse staff',
  delivery_manager: 'Delivery manager',
  driver: 'Driver',
};

const describe = (roles: StaffMember['roles']) =>
  roles
    .map(
      (r) =>
        `${ROLE_NAMES[r.role]}${r.countryCode ? `, ${COUNTRY_NAMES[r.countryCode]}` : ''}`,
    )
    .join('; ');

/** A role and country chooser. A group admin has no country. */
function RoleFields({
  roles,
  countries,
  value,
  onChange,
}: {
  roles: readonly Role[];
  countries: readonly CountryCode[];
  value: { role: Role; countryCode: CountryCode | '' };
  onChange: (next: { role: Role; countryCode: CountryCode | '' }) => void;
}) {
  const select =
    'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';
  return (
    <>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Role
        <select
          className={select}
          value={value.role}
          onChange={(e) =>
            onChange({
              role: e.target.value as Role,
              countryCode:
                e.target.value === 'super_admin'
                  ? ''
                  : value.countryCode || countries[0] || '',
            })
          }
        >
          {roles.map((role) => (
            <option key={role} value={role}>
              {ROLE_NAMES[role]}
            </option>
          ))}
        </select>
      </label>
      {value.role !== 'super_admin' ? (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Country
          <select
            className={select}
            value={value.countryCode}
            onChange={(e) =>
              onChange({ ...value, countryCode: e.target.value as CountryCode })
            }
          >
            {countries.map((code) => (
              <option key={code} value={code}>
                {COUNTRY_NAMES[code]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </>
  );
}

function Invite({
  client,
  roles,
  countries,
  onSent,
}: {
  client: SessionClient;
  roles: readonly Role[];
  countries: readonly CountryCode[];
  onSent: () => void;
}) {
  const [form, setForm] = useState({ name: '', email: '' });
  const [pick, setPick] = useState<{
    role: Role;
    countryCode: CountryCode | '';
  }>({ role: roles[0]!, countryCode: countries[0] ?? '' });
  const [link, setLink] = useState<string>();
  const { busy, error, run } = useAction();

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Invite someone</h2>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          setLink(undefined);
          void run(async () => {
            const result = await client.call((api) =>
              api.inviteStaff({
                name: form.name,
                email: form.email,
                role: pick.role,
                ...(pick.countryCode && { countryCode: pick.countryCode }),
              }),
            );
            setForm({ name: '', email: '' });
            if (result.devToken) {
              setLink(`${location.origin}/?invite=${result.devToken}`);
            }
            onSent();
          });
        }}
      >
        <TextField
          label="Name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Email"
          type="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <RoleFields
          roles={roles}
          countries={countries}
          value={pick}
          onChange={setPick}
        />
        <div className="flex items-end">
          <Button type="submit" disabled={busy}>
            {busy ? 'Sending' : 'Send invitation'}
          </Button>
        </div>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
      {link ? (
        <Alert tone="warning" title="Development only">
          No email is sent from this environment. Give this one-time link to the
          person: <br />
          <span dir="ltr" className="break-all font-mono text-sm">
            {link}
          </span>
        </Alert>
      ) : null}
    </Card>
  );
}

function Member({
  client,
  member,
  self,
  roles,
  countries,
  reload,
}: {
  client: SessionClient;
  member: StaffMember;
  self: boolean;
  roles: readonly Role[];
  countries: readonly CountryCode[];
  reload: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const first = member.roles[0];
  const [pick, setPick] = useState<{
    role: Role;
    countryCode: CountryCode | '';
  }>({
    role: first?.role ?? roles[0]!,
    countryCode: first?.countryCode ?? countries[0] ?? '',
  });
  const { busy, error, run } = useAction();
  const suspended = member.status === 'suspended';

  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            {member.name}{' '}
            {self ? <span className="text-muted">(you)</span> : null}
          </p>
          <p className="text-sm text-muted">{member.email ?? member.phone}</p>
          <p className="text-sm">{describe(member.roles)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={suspended ? 'error' : 'success'}>
            {suspended ? 'Suspended' : 'Active'}
          </Badge>
          <Badge tone={member.mfaEnabled ? 'success' : 'neutral'}>
            {member.mfaEnabled ? 'Two-step on' : 'Two-step off'}
          </Badge>
          {!self ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(!editing)}
              >
                Change access
              </Button>
              <Button
                size="sm"
                variant={suspended ? 'secondary' : 'danger'}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) =>
                      suspended
                        ? api.activateStaff(member.id)
                        : api.suspendStaff(member.id),
                    );
                    reload();
                  })
                }
              >
                {suspended ? 'Reactivate' : 'Suspend'}
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {editing ? (
        <form
          className="grid gap-3 rounded-xl bg-surface-muted p-3 sm:grid-cols-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.setStaffRoles(member.id, {
                  roles: [
                    {
                      role: pick.role,
                      ...(pick.countryCode && {
                        countryCode: pick.countryCode,
                      }),
                    },
                  ],
                }),
              );
              setEditing(false);
              reload();
            });
          }}
        >
          <RoleFields
            roles={roles}
            countries={countries}
            value={pick}
            onChange={setPick}
          />
          <div className="flex items-end">
            <Button type="submit" size="sm" disabled={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

/** Staff members, invitations, suspending and access changes. */
export function TeamView({
  client,
  user,
  countries,
}: {
  client: SessionClient;
  user: User;
  countries: CountryCode[];
}) {
  const team = useLoad(`team-${user.id}`, () =>
    client.call((api) => api.team()),
  );
  const { busy, error, run } = useAction();
  const group = user.roles.some((r) => r.role === 'super_admin');
  // A country admin hands out everyday roles only.
  const roles = group
    ? ROLES
    : ROLES.filter((r) => r !== 'super_admin' && r !== 'country_admin');

  if (!team.data) {
    return team.error ? (
      <Alert tone="error" title={team.error} />
    ) : (
      <Spinner label="Loading the team" />
    );
  }
  const pending = team.data.invitations.filter((i) => i.status === 'pending');

  return (
    <div className="flex flex-col gap-5">
      <Invite
        client={client}
        roles={roles}
        countries={countries}
        onSent={team.reload}
      />

      {pending.length > 0 ? (
        <Card className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">Waiting to join</h2>
          <ul className="flex flex-col divide-y divide-border">
            {pending.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div>
                  <p className="font-medium">
                    {invitation.name}{' '}
                    <span className="text-muted">{invitation.email}</span>
                  </p>
                  <p className="text-sm text-muted">
                    {describe(invitation.roles)} · expires{' '}
                    {new Date(invitation.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await client.call((api) =>
                        api.revokeInvitation(invitation.id),
                      );
                      team.reload();
                    })
                  }
                >
                  Withdraw
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}

      {team.data.members.length === 0 ? (
        <EmptyState title="No staff yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {team.data.members.map((member) => (
            <Member
              key={member.id}
              client={client}
              member={member}
              self={member.id === user.id}
              roles={roles}
              countries={countries}
              reload={team.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
