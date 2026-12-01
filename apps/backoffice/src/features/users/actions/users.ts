'use server';

import { ConvexHttpClient } from 'convex/browser';
import { api } from '@zephyra/convex/_generated/api';
import type { Doc, Id } from '@zephyra/convex/_generated/dataModel';
import {
  actionFailure,
  fieldsOf,
  isFilledString,
  runAction,
  type ActionFailure,
} from '@/features/auth/lib/run-action';
import type { SessionPayload } from '@/features/auth/lib/session';
import type { AdminRole, AdminUser } from '../types';

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LIST_FAILURE = 'Error al cargar los administradores';
const GET_FAILURE = 'Error al cargar el administrador';
const SAVE_FAILURE = 'Error al guardar';
const REMOVE_FAILURE = 'Error al eliminar';

const NAME_ERROR = 'El nombre es requerido';
const EMAIL_ERROR = 'Ingresa un email válido';
const PASSWORD_ERROR = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`;

const MESSAGES: ReadonlyMap<unknown, string> = new Map([
  ['EMAIL_TAKEN', 'Ya existe un usuario con este email'],
  ['USER_NOT_FOUND', 'Usuario no encontrado'],
]);

type AdminUserActionResult = { success: true } | ActionFailure;

// Server-only (no NEXT_PUBLIC_), read inside the call. Unset = fail closed,
// before any Convex call. Convex checks the account and its stored role.
const getCredentials = (session: SessionPayload) => {
  const serverSecret = process.env.SERVER_ACTION_SECRET;
  if (!serverSecret) {
    throw new Error('SERVER_ACTION_SECRET is not set');
  }
  return { userId: session.userId, serverSecret };
};

const toAdminUser = (
  user: Omit<Doc<'adminUsers'>, 'passwordHash'>
): AdminUser => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  isActive: user.isActive,
  createdAt: user.createdAt,
  lastLoginAt: user.lastLoginAt,
});

const isEmail = (value: unknown): value is string =>
  typeof value === 'string' && EMAIL_RE.test(value.trim());

const isPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= MIN_PASSWORD_LENGTH;

const isRole = (value: unknown): value is AdminRole =>
  value === 'superadmin' || value === 'admin';

export const listAdminUsers = async (): Promise<
  { success: true; users: AdminUser[] } | ActionFailure
> =>
  runAction('List admin users', LIST_FAILURE, MESSAGES, async (session) => {
    const users = await convex.query(
      api.adminUsers.list,
      getCredentials(session)
    );
    return { success: true, users: users.map(toAdminUser) };
  });

export const getAdminUser = async (
  targetId: string
): Promise<{ success: true; user: AdminUser | null } | ActionFailure> =>
  runAction('Get admin user', GET_FAILURE, MESSAGES, async (session) => {
    if (!isFilledString(targetId)) return actionFailure(GET_FAILURE);

    const user = await convex.query(api.adminUsers.getById, {
      targetId: targetId as Id<'adminUsers'>,
      ...getCredentials(session),
    });
    return { success: true, user: user && toAdminUser(user) };
  });

export const createAdminUser = async (input: {
  email: string;
  name: string;
  password: string;
  role: AdminRole;
}): Promise<AdminUserActionResult> =>
  runAction('Create admin user', SAVE_FAILURE, MESSAGES, async (session) => {
    const { email, name, password, role } = fieldsOf(input);
    if (!isFilledString(name)) return actionFailure(NAME_ERROR);
    if (!isEmail(email)) return actionFailure(EMAIL_ERROR);
    if (!isPassword(password)) return actionFailure(PASSWORD_ERROR);
    if (!isRole(role)) return actionFailure(SAVE_FAILURE);

    await convex.mutation(api.adminUsers.create, {
      email,
      name,
      password,
      role,
      ...getCredentials(session),
    });
    return { success: true };
  });

/** Fields left undefined do not change. Neither does an empty password. */
export const updateAdminUser = async (
  targetId: string,
  input: {
    email?: string;
    name?: string;
    password?: string;
    role?: AdminRole;
    isActive?: boolean;
  }
): Promise<AdminUserActionResult> =>
  runAction('Update admin user', SAVE_FAILURE, MESSAGES, async (session) => {
    if (!isFilledString(targetId) || typeof input !== 'object' || input === null) {
      return actionFailure(SAVE_FAILURE);
    }
    const fields = fieldsOf(input);
    const { email, name, role, isActive } = fields;
    const password = fields.password === '' ? undefined : fields.password;
    if (name !== undefined && !isFilledString(name)) return actionFailure(NAME_ERROR);
    if (email !== undefined && !isEmail(email)) {
      return actionFailure(EMAIL_ERROR);
    }
    if (password !== undefined && !isPassword(password)) {
      return actionFailure(PASSWORD_ERROR);
    }
    if (role !== undefined && !isRole(role)) return actionFailure(SAVE_FAILURE);
    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return actionFailure(SAVE_FAILURE);
    }
    if (targetId === session.userId && role === 'admin') {
      return actionFailure('No puedes cambiar tu propio rol');
    }

    await convex.mutation(api.adminUsers.update, {
      targetId: targetId as Id<'adminUsers'>,
      email,
      name,
      password,
      role,
      isActive,
      ...getCredentials(session),
    });
    return { success: true };
  });

export const removeAdminUser = async (
  targetId: string
): Promise<AdminUserActionResult> =>
  runAction('Remove admin user', REMOVE_FAILURE, MESSAGES, async (session) => {
    if (!isFilledString(targetId)) return actionFailure(REMOVE_FAILURE);
    if (targetId === session.userId) {
      return actionFailure('No puedes eliminarte a ti mismo');
    }

    await convex.mutation(api.adminUsers.remove, {
      targetId: targetId as Id<'adminUsers'>,
      ...getCredentials(session),
    });
    return { success: true };
  });
