'use server';

import { ConvexHttpClient } from 'convex/browser';
import { api } from '@zephyra/convex/_generated/api';
import { getSession, type SessionPayload } from '@/features/auth/lib/session';
import { ENTITY_TYPES, type EntityType, type TrashItem } from '../types';

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

const SESSION_ERROR = 'Tu sesión venció. Vuelve a iniciar sesión';
const SUPERADMIN_ERROR =
  'Solo los superadministradores pueden gestionar cuentas de administradores';

export type TrashListResult =
  | { success: true; items: TrashItem[] }
  | { success: false; error: string };

export type TrashActionResult =
  | { success: true }
  | { success: false; error: string };

type Credentials = {
  userId: SessionPayload['userId'];
  serverSecret: string;
};

// Server-only (no NEXT_PUBLIC_), read inside the call. Unset = fail closed,
// before any Convex call.
const getCredentials = (session: SessionPayload): Credentials => {
  const serverSecret = process.env.SERVER_ACTION_SECRET;
  if (!serverSecret) {
    throw new Error('SERVER_ACTION_SECRET is not set');
  }
  return { userId: session.userId, serverSecret };
};

// Convex error messages can echo the call arguments, so only the error name
// and the Convex request id are logged.
const logFailure = (action: string, error: unknown): void => {
  const name = error instanceof Error ? error.name : 'unknown';
  const message = error instanceof Error ? error.message : '';
  const requestId = message.match(/\[Request ID: (\w+)\]/)?.[1] ?? 'none';
  console.error(`Trash ${action} failed: ${name} (request id: ${requestId})`);
};

const isEntityType = (value: unknown): value is EntityType =>
  ENTITY_TYPES.some((entityType) => entityType === value);

/** Shared path of the two writes. Arguments come from the browser. */
const runOnItem = async (
  action: string,
  entityType: unknown,
  entityId: unknown,
  failure: string,
  run: (
    args: Credentials & { entityType: EntityType; entityId: string }
  ) => Promise<unknown>
): Promise<TrashActionResult> => {
  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: SESSION_ERROR };
    }
    if (
      !isEntityType(entityType) ||
      typeof entityId !== 'string' ||
      !entityId.trim()
    ) {
      return { success: false, error: failure };
    }
    // Clear message for the screen. Convex checks the stored role.
    if (entityType === 'adminUsers' && session.role !== 'superadmin') {
      return { success: false, error: SUPERADMIN_ERROR };
    }

    await run({ entityType, entityId, ...getCredentials(session) });
    return { success: true };
  } catch (error) {
    logFailure(action, error);
    return { success: false, error: failure };
  }
};

export const listTrash = async (): Promise<TrashListResult> => {
  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: SESSION_ERROR };
    }

    const items = await convex.query(api.trash.list, getCredentials(session));
    return { success: true, items };
  } catch (error) {
    logFailure('list', error);
    return { success: false, error: 'Error al cargar la papelera' };
  }
};

export const restoreTrashItem = async (
  entityType: EntityType,
  entityId: string
): Promise<TrashActionResult> =>
  runOnItem('restore', entityType, entityId, 'Error al restaurar', (args) =>
    convex.mutation(api.trash.restore, args)
  );

export const deleteTrashItem = async (
  entityType: EntityType,
  entityId: string
): Promise<TrashActionResult> =>
  runOnItem('delete', entityType, entityId, 'Error al eliminar', (args) =>
    convex.mutation(api.trash.permanentDelete, args)
  );
