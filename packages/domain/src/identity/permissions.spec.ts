import type { RoleAssignment } from '@mst/contracts';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors.js';
import {
  countriesFor,
  isSuperAdmin,
  requireScope,
  ROLE_PERMISSIONS,
  type Permission,
} from './permissions.js';

const lk = (role: RoleAssignment['role']): RoleAssignment => ({
  role,
  countryCode: 'LK',
});
const everyPermission = [
  ...new Set(Object.values(ROLE_PERMISSIONS).flat()),
] as Permission[];

describe('permissions', () => {
  it('denies by default: no roles means no permission', () => {
    for (const permission of everyPermission) {
      expect(countriesFor([], permission)).toEqual([]);
      expect(() => requireScope([], permission)).toThrow(DomainError);
    }
  });

  it('limits a country role to its own country', () => {
    expect(
      countriesFor([lk('warehouse_staff')], 'inventory.stock.read'),
    ).toEqual(['LK']);
    expect(
      countriesFor([lk('warehouse_staff')], 'inventory.stock.manage'),
    ).toEqual([]);
  });

  it('gives a super admin every country only when the role has no country', () => {
    const admin: RoleAssignment[] = [{ role: 'super_admin' }];
    expect(countriesFor(admin, 'orders.order.read').toSorted()).toEqual([
      'LK',
      'QA',
    ]);
    expect(isSuperAdmin(admin)).toBe(true);
    expect(isSuperAdmin([lk('country_admin')])).toBe(false);
  });

  it('ignores a country-less role that is not a super admin', () => {
    expect(
      countriesFor([{ role: 'country_admin' }], 'orders.order.read'),
    ).toEqual([]);
  });

  it('adds the countries of several assignments', () => {
    const roles: RoleAssignment[] = [
      lk('order_manager'),
      { role: 'order_manager', countryCode: 'QA' },
    ];
    expect(countriesFor(roles, 'orders.order.fulfil').toSorted()).toEqual([
      'LK',
      'QA',
    ]);
  });

  it('keeps drivers to their own deliveries', () => {
    expect(ROLE_PERMISSIONS.driver).toEqual(['delivery.job.perform']);
    for (const permission of everyPermission) {
      if (permission === 'delivery.job.perform') continue;
      expect(countriesFor([lk('driver')], permission)).toEqual([]);
    }
  });

  it('keeps contact messages and nothing else to the group admin', () => {
    expect(countriesFor([lk('country_admin')], 'support.message.read')).toEqual(
      [],
    );
    expect(
      countriesFor([{ role: 'super_admin' }], 'support.message.read'),
    ).not.toEqual([]);
  });

  it('gives every permission to at least one role', () => {
    for (const permission of everyPermission) {
      const holders = Object.entries(ROLE_PERMISSIONS).filter(([, list]) =>
        list.includes(permission),
      );
      expect(holders.length).toBeGreaterThan(0);
    }
  });
});
