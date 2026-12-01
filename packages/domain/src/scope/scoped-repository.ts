import type { CountryCode } from '@mst/contracts';
import type {
  Model,
  QueryFilter,
  QueryOptions,
  UpdateQuery,
  UpdateWithAggregationPipeline,
} from 'mongoose';
import { DomainError } from '../errors.js';
import { requireScope, type Permission } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';

/** What a request may touch: one organization, and some countries. */
export interface Scope {
  organizationId: string;
  countries: readonly CountryCode[];
}

/**
 * The scope a principal has for a permission. Refuses (FORBIDDEN) when the
 * principal has none, so a service cannot get a scope without a permission.
 */
export function scopeFor(principal: Principal, permission: Permission): Scope {
  return {
    organizationId: principal.organizationId,
    countries: requireScope(principal.roles, permission),
  };
}

const scopeFilter = (scope: Scope) => {
  if (scope.countries.length === 0 || !scope.organizationId) {
    // An empty list must never mean "no limit".
    throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
  }
  return {
    organizationId: scope.organizationId,
    countryCode: { $in: [...scope.countries] },
  };
};

/**
 * Reads and changes records of one collection, always inside a scope.
 *
 * Every method takes the scope as its first argument, so a query without one
 * does not compile, and an empty scope is refused. The scope is added with
 * `$and`, so a filter cannot widen it. Use this for any collection that has
 * `organizationId` and `countryCode` (the tenant fields).
 */
export class ScopedRepository<T extends object> {
  constructor(private readonly model: Model<T>) {}

  private limit(scope: Scope, filter: QueryFilter<T> = {}): QueryFilter<T> {
    return { $and: [filter, scopeFilter(scope)] } as QueryFilter<T>;
  }

  find(scope: Scope, filter: QueryFilter<T> = {}) {
    return this.model.find(this.limit(scope, filter));
  }

  findOne(scope: Scope, filter: QueryFilter<T> = {}) {
    return this.model.findOne(this.limit(scope, filter));
  }

  exists(scope: Scope, filter: QueryFilter<T> = {}) {
    return this.model.exists(this.limit(scope, filter));
  }

  countDocuments(scope: Scope, filter: QueryFilter<T> = {}) {
    return this.model.countDocuments(this.limit(scope, filter));
  }

  updateOne(
    scope: Scope,
    filter: QueryFilter<T>,
    update: UpdateQuery<T> | UpdateWithAggregationPipeline,
    options?: Parameters<Model<T>['updateOne']>[2],
  ) {
    return this.model.updateOne(this.limit(scope, filter), update, options);
  }

  findOneAndUpdate(
    scope: Scope,
    filter: QueryFilter<T>,
    update: UpdateQuery<T>,
    options?: QueryOptions<T>,
  ) {
    return this.model.findOneAndUpdate(
      this.limit(scope, filter),
      update,
      options,
    );
  }
}
