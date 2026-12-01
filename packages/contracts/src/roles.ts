import { z } from 'zod';
import { countryCodeSchema } from './markets.js';

export const ROLES = [
  'super_admin',
  'country_admin',
  'order_manager',
  'warehouse_staff',
  'delivery_manager',
  'driver',
] as const;
export const roleSchema = z.enum(ROLES);
export const roleAssignmentSchema = z.object({
  role: roleSchema,
  /** Absent means every country. Only a super admin has no country. */
  countryCode: countryCodeSchema.optional(),
});

export type Role = z.infer<typeof roleSchema>;
export type RoleAssignment = z.infer<typeof roleAssignmentSchema>;
