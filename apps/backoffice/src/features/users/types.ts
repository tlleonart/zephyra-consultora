import type { Id } from '@zephyra/convex/_generated/dataModel';

export type AdminRole = 'superadmin' | 'admin';

export interface AdminUser {
  _id: Id<'adminUsers'>;
  name: string;
  email: string;
  role: AdminRole;
  isActive: boolean;
  createdAt: number;
  lastLoginAt?: number;
}
