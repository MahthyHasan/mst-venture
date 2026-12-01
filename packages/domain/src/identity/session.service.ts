import type { RoleAssignment, SessionList, TokenPair } from '@mst/contracts';
import type { Models } from '@mst/db';
import { Types } from 'mongoose';
import { DomainError } from '../errors.js';
import { requiresMfa } from './permissions.js';
import {
  AccessTokens,
  createRefreshToken,
  parseRefreshToken,
} from './tokens.js';

const DAY = 24 * 60 * 60 * 1000;
/** A session ends after this long without a refresh. */
export const SESSION_IDLE_MS = 30 * DAY;
/** A session ends after this long even when it is used. */
export const SESSION_MAX_MS = 90 * DAY;
const REMEMBERED_TOKENS = 100;

/** Who is making a request. */
export interface Principal {
  userId: string;
  sessionId: string;
  organizationId: string;
  /** Staff access. Empty for customers, and while MFA setup is pending. */
  roles: RoleAssignment[];
  /** True when the account's roles are held back until two-step sign-in is set up. */
  mfaSetupRequired?: boolean;
}

type RevokeReason = 'logout' | 'reuse' | 'account';

const signedOut = () =>
  new DomainError('UNAUTHENTICATED', 'Sign in again to continue.');

/** Plain role objects from the stored account. */
export function toRoles(
  stored: { role: string; countryCode?: string | null }[] | null | undefined,
): RoleAssignment[] {
  return (stored ?? []).map(
    ({ role, countryCode }) =>
      ({ role, ...(countryCode && { countryCode }) }) as RoleAssignment,
  );
}

export class SessionService {
  constructor(
    private readonly models: Pick<Models, 'Session' | 'User'>,
    private readonly accessTokens: AccessTokens,
    private readonly now: () => Date = () => new Date(),
    private readonly options: { requireAdminMfa: boolean } = {
      requireAdminMfa: false,
    },
  ) {}

  async start(
    user: { userId: string; organizationId: string },
    userAgent?: string,
  ): Promise<TokenPair> {
    const now = this.now();
    const id = new Types.ObjectId();
    const refresh = createRefreshToken(id.toString());
    const expiresAt = new Date(now.getTime() + SESSION_IDLE_MS);

    await this.models.Session.create({
      _id: id,
      organizationId: user.organizationId,
      userId: user.userId,
      tokenHash: refresh.hash,
      userAgent: userAgent?.slice(0, 200),
      lastUsedAt: now,
      expiresAt,
      absoluteExpiresAt: new Date(now.getTime() + SESSION_MAX_MS),
    });

    return this.tokenPair(
      { userId: user.userId, sessionId: id.toString() },
      refresh.token,
      expiresAt,
    );
  }

  /**
   * Replaces the refresh token. A token that was already replaced signs the
   * whole session out, because someone else may hold a copy.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const presented = parseRefreshToken(refreshToken);
    if (!presented) throw signedOut();

    const now = this.now();
    const session = await this.models.Session.findById(
      presented.sessionId,
    ).select('+tokenHash +usedTokenHashes');
    if (!session || session.revokedAt || session.expiresAt <= now) {
      throw signedOut();
    }

    if (session.tokenHash !== presented.hash) {
      // An unknown secret changes nothing; otherwise anyone who learned a
      // session ID could sign that user out.
      if (session.usedTokenHashes.includes(presented.hash)) {
        await this.revoke({ _id: session._id }, 'reuse');
      }
      throw signedOut();
    }

    const user = await this.models.User.exists({
      _id: session.userId,
      status: 'active',
    });
    if (!user) {
      await this.revoke({ _id: session._id }, 'account');
      throw signedOut();
    }

    const next = createRefreshToken(presented.sessionId);
    const expiresAt = new Date(
      Math.min(
        now.getTime() + SESSION_IDLE_MS,
        session.absoluteExpiresAt.getTime(),
      ),
    );
    // Succeeds only if the token is still the current one.
    const rotated = await this.models.Session.updateOne(
      { _id: session._id, tokenHash: presented.hash, revokedAt: null },
      {
        $set: { tokenHash: next.hash, lastUsedAt: now, expiresAt },
        $push: {
          usedTokenHashes: {
            $each: [presented.hash],
            $slice: -REMEMBERED_TOKENS,
          },
        },
      },
    );
    if (rotated.modifiedCount !== 1) {
      // The same token was used twice at once.
      await this.revoke({ _id: session._id }, 'reuse');
      throw signedOut();
    }

    return this.tokenPair(
      {
        userId: session.userId.toString(),
        sessionId: presented.sessionId,
      },
      next.token,
      expiresAt,
    );
  }

  /**
   * Checks an access token against the stored session and account, so that
   * signing out or suspending an account takes effect immediately.
   */
  async authenticate(accessToken: string): Promise<Principal> {
    const now = this.now();
    const claims = await this.accessTokens.verify(accessToken, now);
    if (!claims) throw signedOut();

    const [session, user] = await Promise.all([
      this.models.Session.exists({
        _id: claims.sessionId,
        userId: claims.userId,
        revokedAt: null,
        expiresAt: { $gt: now },
      }),
      this.models.User.findOne({ _id: claims.userId, status: 'active' })
        .select('organizationId roles mfaEnabled')
        .lean(),
    ]);
    if (!session || !user) throw signedOut();

    const roles = toRoles(user.roles);
    // Admins who have not set up two-step sign-in keep their session, but
    // hold no roles, so every staff route refuses them until they do.
    if (
      this.options.requireAdminMfa &&
      requiresMfa(roles) &&
      !user.mfaEnabled
    ) {
      return {
        ...claims,
        organizationId: user.organizationId.toString(),
        roles: [],
        mfaSetupRequired: true,
      };
    }
    return {
      ...claims,
      organizationId: user.organizationId.toString(),
      roles,
    };
  }

  async list(principal: Principal): Promise<SessionList> {
    const sessions = await this.models.Session.find({
      userId: principal.userId,
      revokedAt: null,
      expiresAt: { $gt: this.now() },
    })
      .sort({ lastUsedAt: -1 })
      .lean();

    return {
      sessions: sessions.map((session) => ({
        id: session._id.toString(),
        userAgent: session.userAgent ?? undefined,
        createdAt: session.createdAt.toISOString(),
        lastUsedAt: session.lastUsedAt.toISOString(),
        current: session._id.toString() === principal.sessionId,
      })),
    };
  }

  /** Signs out one session belonging to the person asking. */
  async revokeOwn(principal: Principal, sessionId: string): Promise<void> {
    // Filtering by owner keeps other people's sessions out of reach.
    const revoked = await this.revoke(
      { _id: sessionId, userId: principal.userId },
      'logout',
    );
    if (revoked === 0) {
      throw new DomainError('NOT_FOUND', 'Session not found.');
    }
  }

  async revokeAll(userId: string, reason: RevokeReason): Promise<number> {
    return this.revoke({ userId }, reason);
  }

  private async revoke(
    filter: { _id?: string | Types.ObjectId; userId?: string },
    reason: RevokeReason,
  ): Promise<number> {
    const result = await this.models.Session.updateMany(
      { ...filter, revokedAt: null },
      { $set: { revokedAt: this.now(), revokedReason: reason } },
    );
    return result.modifiedCount;
  }

  private async tokenPair(
    claims: { userId: string; sessionId: string },
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<TokenPair> {
    const access = await this.accessTokens.issue(claims, this.now());
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }
}
