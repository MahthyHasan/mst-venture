import {
  COUNTRY_CODES,
  type CountryCode,
  type Role,
  type RoleAssignment,
} from '@mst/contracts';
import { DomainError } from '../errors.js';

/** Written as module.resource.action. */
export type Permission =
  | 'orders.order.read'
  | 'orders.order.fulfil'
  | 'delivery.assignment.manage'
  | 'delivery.driver.manage'
  | 'delivery.cash.manage'
  | 'delivery.job.perform'
  | 'inventory.stock.read'
  | 'inventory.stock.manage'
  | 'inventory.adjust.request'
  | 'inventory.adjust.approve'
  | 'inventory.transfer.manage'
  | 'inventory.outbox.manage'
  | 'procurement.manage'
  | 'procurement.approve'
  | 'procurement.receive'
  | 'audit.log.read'
  | 'catalog.product.manage'
  | 'catalog.taxonomy.manage'
  | 'catalog.coupon.manage'
  | 'fulfilment.assign'
  | 'payments.read'
  | 'payments.verify'
  | 'payments.refund.request'
  | 'payments.refund.approve'
  | 'payments.reconcile'
  | 'support.message.read'
  | 'staff.member.manage'
  | 'setup.location.manage'
  | 'setup.market.manage';

const everythingButDriving: Permission[] = [
  'orders.order.read',
  'orders.order.fulfil',
  'delivery.assignment.manage',
  'delivery.driver.manage',
  'delivery.cash.manage',
  'inventory.stock.read',
  'inventory.stock.manage',
  'inventory.adjust.request',
  'inventory.adjust.approve',
  'inventory.transfer.manage',
  'inventory.outbox.manage',
  'procurement.manage',
  'procurement.approve',
  'procurement.receive',
  'audit.log.read',
  'catalog.product.manage',
  'catalog.coupon.manage',
  'fulfilment.assign',
  'payments.read',
  'payments.verify',
  'payments.refund.request',
  'payments.refund.approve',
  'payments.reconcile',
  'staff.member.manage',
  'setup.location.manage',
];

/** Roles that can change other people's access or the setup of a country. */
export const requiresMfa = (roles: readonly RoleAssignment[]) =>
  roles.some((r) => r.role === 'super_admin' || r.role === 'country_admin');

export const isSuperAdmin = (roles: readonly RoleAssignment[]) =>
  roles.some((r) => r.role === 'super_admin');

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: [
    ...everythingButDriving,
    'support.message.read',
    'setup.market.manage',
    'catalog.taxonomy.manage',
  ],
  country_admin: everythingButDriving,
  order_manager: [
    'orders.order.read',
    'orders.order.fulfil',
    'fulfilment.assign',
    'payments.read',
    'payments.refund.request',
  ],
  warehouse_staff: [
    'orders.order.read',
    'orders.order.fulfil',
    'inventory.stock.read',
    'inventory.adjust.request',
    'inventory.transfer.manage',
    'procurement.receive',
    'delivery.cash.manage',
  ],
  delivery_manager: [
    'orders.order.read',
    'delivery.assignment.manage',
    'delivery.driver.manage',
    'delivery.cash.manage',
  ],
  driver: ['delivery.job.perform'],
};

/**
 * The countries in which these roles grant the permission. An empty list means
 * not allowed. A role without a country counts only for a super admin.
 */
export function countriesFor(
  roles: readonly RoleAssignment[],
  permission: Permission,
): CountryCode[] {
  const countries = new Set<CountryCode>();
  for (const { role, countryCode } of roles) {
    if (!ROLE_PERMISSIONS[role].includes(permission)) continue;
    if (countryCode) countries.add(countryCode);
    else if (role === 'super_admin') {
      for (const code of COUNTRY_CODES) countries.add(code);
    }
  }
  return [...countries];
}

/**
 * The countries a query must be limited to. Services build their database
 * filters from this, so they cannot run without a permission check.
 */
export function requireScope(
  roles: readonly RoleAssignment[],
  permission: Permission,
): CountryCode[] {
  const countries = countriesFor(roles, permission);
  if (countries.length === 0) {
    throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
  }
  return countries;
}
