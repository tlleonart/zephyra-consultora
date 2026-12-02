'use server';

import { ConvexHttpClient } from 'convex/browser';
import { api } from '@zephyra/convex/_generated/api';
import { logConvexFailure } from '@/lib/log-convex-failure';
import { getLearnerSession } from '../lib/session';

export interface SetPasswordResult {
  success: boolean;
  error?: string;
}

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

const GENERIC_ERROR = 'No se pudo actualizar la contraseña';
// Same rules as the Convex mutation.
const MIN_LENGTH = 8;
const NON_ALPHANUM_RE = /[^A-Za-z0-9]/;

export const setLearnerPassword = async (
  password: string
): Promise<SetPasswordResult> => {
  const session = await getLearnerSession();
  if (!session) {
    return { success: false, error: 'sesión inválida' };
  }

  // The argument comes from the browser.
  if (typeof password !== 'string') {
    return { success: false, error: GENERIC_ERROR };
  }
  if (password.length < MIN_LENGTH) {
    return {
      success: false,
      error: `La contraseña debe tener al menos ${MIN_LENGTH} caracteres`,
    };
  }
  if (!NON_ALPHANUM_RE.test(password)) {
    return {
      success: false,
      error: 'La contraseña debe incluir al menos un carácter no alfanumérico',
    };
  }

  // Server-only (no NEXT_PUBLIC_), read inside the call. Unset = fail closed,
  // before any Convex call.
  const serverSecret = process.env.SERVER_ACTION_SECRET;
  if (!serverSecret) {
    console.error('setLearnerPassword: SERVER_ACTION_SECRET is not set');
    return { success: false, error: GENERIC_ERROR };
  }

  try {
    await convex.mutation(api.lms.auth.setLearnerPassword, {
      learnerId: session.learnerId,
      password,
      serverSecret,
    });
    return { success: true };
  } catch (error) {
    logConvexFailure('setLearnerPassword', error);
    return { success: false, error: GENERIC_ERROR };
  }
};
