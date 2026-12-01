import type { Model } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../errors.js';
import { ScopedRepository, scopeFor, type Scope } from './scoped-repository.js';

/** A stand-in model that records the filters it is given. */
function fakeModel() {
  const calls: { method: string; filter: unknown }[] = [];
  const record = (method: string) =>
    vi.fn((filter: unknown) => {
      calls.push({ method, filter });
      return {};
    });
  const model = {
    find: record('find'),
    findOne: record('findOne'),
    exists: record('exists'),
    countDocuments: record('countDocuments'),
    updateOne: record('updateOne'),
    findOneAndUpdate: record('findOneAndUpdate'),
  } as unknown as Model<object>;
  return { model, calls };
}

const lk: Scope = { organizationId: 'org1', countries: ['LK'] };

describe('scoped repository', () => {
  it('adds the organization and countries to every kind of query', () => {
    const { model, calls } = fakeModel();
    const repository = new ScopedRepository(model);

    repository.find(lk, { name: 'a' });
    repository.findOne(lk, { name: 'a' });
    repository.exists(lk);
    repository.countDocuments(lk);
    repository.updateOne(lk, { name: 'a' }, { $set: { name: 'b' } });
    repository.findOneAndUpdate(lk, { name: 'a' }, { $set: { name: 'b' } });

    expect(calls).toHaveLength(6);
    for (const { filter } of calls) {
      expect(JSON.stringify(filter)).toContain(
        JSON.stringify({
          organizationId: 'org1',
          countryCode: { $in: ['LK'] },
        }),
      );
    }
  });

  it('cannot be widened by the filter that is passed in', () => {
    const { model, calls } = fakeModel();
    new ScopedRepository(model).find(lk, {
      countryCode: 'QA',
    } as never);

    // Both conditions must hold, so a Qatar filter finds nothing in Sri Lanka's scope.
    expect(calls[0]!.filter).toEqual({
      $and: [
        { countryCode: 'QA' },
        { organizationId: 'org1', countryCode: { $in: ['LK'] } },
      ],
    });
  });

  it('refuses an empty scope instead of reading everything', () => {
    const { model, calls } = fakeModel();
    const repository = new ScopedRepository(model);

    expect(() =>
      repository.find({ organizationId: 'org1', countries: [] }),
    ).toThrow(DomainError);
    expect(() =>
      repository.updateOne(
        { organizationId: '', countries: ['LK'] },
        {},
        { $set: {} },
      ),
    ).toThrow(DomainError);
    expect(calls).toHaveLength(0);
  });

  it('gives a scope only to someone with the permission', () => {
    const principal = (roles: never[]) => ({
      userId: 'u',
      sessionId: 's',
      organizationId: 'org1',
      roles,
    });

    expect(() => scopeFor(principal([]), 'orders.order.read')).toThrow(
      DomainError,
    );
    expect(
      scopeFor(
        principal([{ role: 'order_manager', countryCode: 'QA' }] as never[]),
        'orders.order.read',
      ),
    ).toEqual({ organizationId: 'org1', countries: ['QA'] });
  });
});
