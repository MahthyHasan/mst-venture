import { createHash, randomBytes } from 'node:crypto';
import type {
  AcceptInvitationRequest,
  CountryCode,
  Invitation,
  InviteStaffRequest,
  InviteStaffResult,
  Role,
  RoleAssignment,
  StaffMember,
  Team,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import { hashPassword } from '../identity/passwords.js';
import {
  countriesFor,
  isSuperAdmin,
  requireScope,
} from '../identity/permissions.js';
import {
  toRoles,
  type Principal,
  type SessionService,
} from '../identity/session.service.js';
import type { Notifier } from '../notify/notifier.js';
import { inTransaction } from '../transaction.js';

export const INVITATION_DAYS = 7;

/** Roles a country admin may hand out. Admin roles come from the group admin. */
const COUNTRY_GRANTABLE: readonly Role[] = [
  'order_manager',
  'warehouse_staff',
  'delivery_manager',
  'driver',
];

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

const forbidden = () =>
  new DomainError('FORBIDDEN', 'You are not allowed to do this.');

const badLink = () =>
  new DomainError(
    'INVALID',
    'This invitation link is not valid or has expired.',
  );

type StaffModels = Pick<Models, 'User' | 'Invitation' | 'Organization'>;

interface UserRecord {
  _id: { toString(): string };
  name: string;
  email?: string | null;
  phone?: string | null;
  roles?: { role: string; countryCode?: string | null }[] | null;
  status: 'active' | 'suspended';
  mfaEnabled?: boolean | null;
}

const toMember = (user: UserRecord): StaffMember => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email ?? undefined,
  phone: user.phone ?? undefined,
  roles: toRoles(user.roles),
  status: user.status,
  mfaEnabled: Boolean(user.mfaEnabled),
});

/**
 * Staff access: who is on the team, invitations, suspending and role changes.
 * A group admin manages everyone. A country admin manages only people who work
 * in their own country, and cannot hand out admin roles.
 */
export class StaffService {
  constructor(
    private readonly connection: Connection,
    private readonly models: StaffModels,
    private readonly sessions: SessionService,
    private readonly notifier: Notifier,
    private readonly options: { exposeDevTokens: boolean },
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async team(principal: Principal): Promise<Team> {
    const scope = requireScope(principal.roles, 'staff.member.manage');
    const everything = isSuperAdmin(principal.roles);
    const reach = everything
      ? {}
      : { roles: { $elemMatch: { countryCode: { $in: scope } } } };

    const [members, invitations] = await Promise.all([
      this.models.User.find({
        organizationId: principal.organizationId,
        'roles.0': { $exists: true },
        ...reach,
      })
        .sort({ name: 1 })
        .lean(),
      this.models.Invitation.find({
        organizationId: principal.organizationId,
        acceptedAt: null,
        ...reach,
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const inviterIds = [
      ...new Set(invitations.map((i) => String(i.invitedByUserId))),
    ];
    const inviters = await this.models.User.find({ _id: { $in: inviterIds } })
      .select('name')
      .lean();
    const names = new Map(inviters.map((u) => [String(u._id), u.name]));

    return {
      members: members.map(toMember),
      invitations: invitations.map((i) =>
        this.toInvitation(i, names.get(String(i.invitedByUserId))),
      ),
    };
  }

  async invite(
    principal: Principal,
    input: InviteStaffRequest,
  ): Promise<InviteStaffResult> {
    const roles: RoleAssignment[] = [
      {
        role: input.role,
        ...(input.countryCode && { countryCode: input.countryCode }),
      },
    ];
    this.assertCanGrant(principal, roles);

    if (!this.notifier.available) {
      throw new DomainError(
        'UNAVAILABLE',
        'Invitations cannot be sent yet. Connect an email provider first.',
      );
    }
    if (
      await this.models.User.exists({
        organizationId: principal.organizationId,
        email: input.email,
      })
    ) {
      throw new DomainError(
        'CONFLICT',
        'This email address already has an account.',
      );
    }

    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 86_400_000);

    const created = await inTransaction(this.connection, async (session) => {
      // A new invitation replaces an earlier one still waiting for the same person.
      await this.models.Invitation.updateMany(
        {
          organizationId: principal.organizationId,
          email: input.email,
          acceptedAt: null,
          revokedAt: null,
        },
        { $set: { revokedAt: now } },
        { session },
      );
      const [invitation] = await this.models.Invitation.create(
        [
          {
            organizationId: principal.organizationId,
            email: input.email,
            name: input.name,
            roles,
            invitedByUserId: principal.userId,
            tokenHash: sha256(token),
            expiresAt,
          },
        ],
        { session },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          ...(input.countryCode && { countryCode: input.countryCode }),
          actorUserId: principal.userId,
          action: 'staff.invited',
          targetType: 'invitation',
          targetId: invitation!._id.toString(),
          summary: `Invited ${input.name} as ${input.role}`,
          after: { role: input.role, countryCode: input.countryCode ?? null },
        },
        session,
      );
      return invitation!;
    });

    const inviter = await this.models.User.findById(principal.userId)
      .select('name')
      .lean();
    await this.notifier.sendInvitation({
      email: input.email,
      name: input.name,
      token,
      invitedBy: inviter?.name ?? 'MST Venture',
      expiresAt,
    });

    return {
      invitation: this.toInvitation(created, inviter?.name),
      ...(this.options.exposeDevTokens && { devToken: token }),
    };
  }

  async revokeInvitation(principal: Principal, id: string): Promise<void> {
    requireScope(principal.roles, 'staff.member.manage');
    const invitation = await this.models.Invitation.findOne({
      _id: id,
      organizationId: principal.organizationId,
      acceptedAt: null,
      revokedAt: null,
    }).lean();
    if (!invitation)
      throw new DomainError('NOT_FOUND', 'Invitation not found.');
    this.assertCanManage(principal, toRoles(invitation.roles));

    await inTransaction(this.connection, async (session) => {
      await this.models.Invitation.updateOne(
        { _id: id },
        { $set: { revokedAt: this.now() } },
        { session },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          ...this.countryOf(toRoles(invitation.roles)),
          actorUserId: principal.userId,
          action: 'staff.invitation_revoked',
          targetType: 'invitation',
          targetId: id,
          summary: `Invitation for ${invitation.name} withdrawn`,
        },
        session,
      );
    });
  }

  /** Public: turns an invitation link into a staff account. */
  async accept(input: AcceptInvitationRequest): Promise<void> {
    const now = this.now();
    // Claims the invitation first, so one link makes one account.
    const invitation = await this.models.Invitation.findOneAndUpdate(
      {
        tokenHash: sha256(input.token),
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      { $set: { acceptedAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!invitation) throw badLink();

    const passwordHash = await hashPassword(input.password);
    try {
      const [user] = await this.models.User.create([
        {
          organizationId: invitation.organizationId,
          name: invitation.name,
          email: invitation.email,
          // The link went to this address, so it is already confirmed.
          emailVerifiedAt: now,
          roles: toRoles(invitation.roles),
          passwordHash,
        },
      ]);
      await this.audit?.record({
        organizationId: String(invitation.organizationId),
        ...this.countryOf(toRoles(invitation.roles)),
        actorUserId: user!._id.toString(),
        action: 'staff.joined',
        targetType: 'user',
        targetId: user!._id.toString(),
        summary: `${invitation.name} accepted an invitation`,
        after: { roles: toRoles(invitation.roles) as never },
      });
    } catch (error) {
      // Gives the link back, so the person can try again.
      await this.models.Invitation.updateOne(
        { _id: invitation._id },
        { $unset: { acceptedAt: '' } },
      );
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This email address already has an account.',
        );
      }
      throw error;
    }
  }

  async suspend(principal: Principal, userId: string): Promise<StaffMember> {
    return this.setStatus(principal, userId, 'suspended');
  }

  async activate(principal: Principal, userId: string): Promise<StaffMember> {
    return this.setStatus(principal, userId, 'active');
  }

  async setRoles(
    principal: Principal,
    userId: string,
    roles: RoleAssignment[],
  ): Promise<StaffMember> {
    if (userId === principal.userId) {
      throw new DomainError('FORBIDDEN', 'You cannot change your own access.');
    }
    const target = await this.target(principal, userId);
    this.assertCanGrant(principal, roles);

    const updated = await inTransaction(this.connection, async (session) => {
      const before = toRoles(target.roles);
      const user = await this.models.User.findOneAndUpdate(
        { _id: userId, organizationId: principal.organizationId },
        { $set: { roles } },
        { session, returnDocument: 'after' },
      ).lean();
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          ...this.countryOf([...before, ...roles]),
          actorUserId: principal.userId,
          action: 'staff.roles_changed',
          targetType: 'user',
          targetId: userId,
          summary: `Access of ${target.name} changed`,
          before: { roles: before as never },
          after: { roles: roles as never },
        },
        session,
      );
      return user!;
    });
    return toMember(updated);
  }

  // ---- helpers ----

  private async setStatus(
    principal: Principal,
    userId: string,
    status: 'active' | 'suspended',
  ): Promise<StaffMember> {
    if (userId === principal.userId) {
      throw new DomainError(
        'FORBIDDEN',
        'You cannot suspend your own account.',
      );
    }
    const target = await this.target(principal, userId);

    const updated = await inTransaction(this.connection, async (session) => {
      const user = await this.models.User.findOneAndUpdate(
        { _id: userId, organizationId: principal.organizationId },
        { $set: { status } },
        { session, returnDocument: 'after' },
      ).lean();
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          ...this.countryOf(toRoles(target.roles)),
          actorUserId: principal.userId,
          action:
            status === 'suspended' ? 'staff.suspended' : 'staff.activated',
          targetType: 'user',
          targetId: userId,
          summary:
            status === 'suspended'
              ? `${target.name} suspended`
              : `${target.name} reactivated`,
          before: { status: target.status },
          after: { status },
        },
        session,
      );
      return user!;
    });
    // Every device is signed out at once, and sign-in is refused from now on.
    if (status === 'suspended')
      await this.sessions.revokeAll(userId, 'account');
    return toMember(updated);
  }

  /** A staff member this principal is allowed to manage. */
  private async target(principal: Principal, userId: string) {
    requireScope(principal.roles, 'staff.member.manage');
    const user = await this.models.User.findOne({
      _id: userId,
      organizationId: principal.organizationId,
      'roles.0': { $exists: true },
    }).lean();
    // Someone outside this person's reach is reported as not found.
    if (!user) throw new DomainError('NOT_FOUND', 'Staff member not found.');
    try {
      this.assertCanManage(principal, toRoles(user.roles));
    } catch {
      throw new DomainError('NOT_FOUND', 'Staff member not found.');
    }
    return user;
  }

  /** Refuses roles that this principal may not hand out. */
  private assertCanGrant(principal: Principal, roles: RoleAssignment[]) {
    const scope = requireScope(principal.roles, 'staff.member.manage');
    const group = isSuperAdmin(principal.roles);
    for (const { role, countryCode } of roles) {
      if (role === 'super_admin') {
        if (!group || countryCode) throw forbidden();
        continue;
      }
      if (!countryCode) {
        throw new DomainError('INVALID', 'Choose a country for this role.');
      }
      if (!scope.includes(countryCode)) throw forbidden();
      if (!group && !COUNTRY_GRANTABLE.includes(role)) throw forbidden();
    }
  }

  /** Refuses people whose access reaches beyond this principal's. */
  private assertCanManage(principal: Principal, roles: RoleAssignment[]) {
    if (isSuperAdmin(principal.roles)) return;
    const scope = countriesFor(principal.roles, 'staff.member.manage');
    const within = roles.every(
      (r) =>
        r.role !== 'super_admin' &&
        r.role !== 'country_admin' &&
        r.countryCode !== undefined &&
        scope.includes(r.countryCode),
    );
    if (!within) throw forbidden();
  }

  /** The country of an action, when it concerns exactly one. */
  private countryOf(roles: RoleAssignment[]): { countryCode?: CountryCode } {
    const countries = [...new Set(roles.flatMap((r) => r.countryCode ?? []))];
    return countries.length === 1 ? { countryCode: countries[0]! } : {};
  }

  private toInvitation(
    record: {
      _id: { toString(): string };
      email: string;
      name: string;
      roles: { role: string; countryCode?: string | null }[];
      expiresAt: Date;
      acceptedAt?: Date | null;
      revokedAt?: Date | null;
    },
    invitedByName?: string,
  ): Invitation {
    const status: Invitation['status'] = record.acceptedAt
      ? 'accepted'
      : record.revokedAt
        ? 'revoked'
        : record.expiresAt <= this.now()
          ? 'expired'
          : 'pending';
    return {
      id: record._id.toString(),
      email: record.email,
      name: record.name,
      roles: toRoles(record.roles),
      invitedByName,
      expiresAt: record.expiresAt.toISOString(),
      status,
    };
  }
}
