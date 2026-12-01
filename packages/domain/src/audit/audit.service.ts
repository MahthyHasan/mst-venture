import type { AuditList, CountryCode } from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession } from 'mongoose';
import { countriesFor, requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';

export interface AuditRecord {
  organizationId: string;
  countryCode?: CountryCode;
  actorUserId?: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  /** Plain values only. Never passwords, tokens, codes or card details. */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

export class AuditService {
  constructor(private readonly models: Pick<Models, 'AuditLog' | 'User'>) {}

  /**
   * Adds an entry. Pass the session of the change being recorded, so the
   * entry exists if and only if the change does.
   */
  async record(entry: AuditRecord, session?: ClientSession): Promise<void> {
    await this.models.AuditLog.create([entry], { session });
  }

  async list(principal: Principal, limit = 100): Promise<AuditList> {
    const scope = requireScope(principal.roles, 'audit.log.read');
    // Entries that belong to no country are for the group admin only.
    const everyCountry = countriesFor(principal.roles, 'audit.log.read').length;
    const seesGroupWide = principal.roles.some((r) => r.role === 'super_admin');

    const logs = await this.models.AuditLog.find({
      $or: [
        { countryCode: { $in: scope } },
        ...(seesGroupWide && everyCountry > 0
          ? [{ countryCode: { $exists: false } }]
          : []),
      ],
    })
      .sort({ createdAt: -1 })
      .limit(Math.min(limit, 200))
      .lean();

    const actorIds = [
      ...new Set(
        logs.flatMap((l) => (l.actorUserId ? [String(l.actorUserId)] : [])),
      ),
    ];
    const actors = await this.models.User.find({ _id: { $in: actorIds } })
      .select('name')
      .lean();
    const names = new Map(actors.map((a) => [String(a._id), a.name]));

    return {
      entries: logs.map((log) => ({
        id: String(log._id),
        at: log.createdAt.toISOString(),
        countryCode: (log.countryCode ?? undefined) as CountryCode | undefined,
        actorName: log.actorUserId
          ? names.get(String(log.actorUserId))
          : undefined,
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        summary: log.summary,
        before: (log.before ?? undefined) as
          Record<string, unknown> | undefined,
        after: (log.after ?? undefined) as Record<string, unknown> | undefined,
      })),
    };
  }
}
