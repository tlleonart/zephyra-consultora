'use server';

import { ConvexHttpClient } from 'convex/browser';
import { api } from '@zephyra/convex/_generated/api';
import type { Id } from '@zephyra/convex/_generated/dataModel';
import {
  actionFailure,
  fieldsOf,
  isFilledString,
  runAction,
  type ActionFailure,
} from '@/features/auth/lib/run-action';
import type { SessionPayload } from '@/features/auth/lib/session';

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

const PRICING_FAILURE = 'Error al guardar el precio';
const ENROLLMENT_FAILURE = 'Error al dar acceso';

const MESSAGES: ReadonlyMap<unknown, string> = new Map([
  ['COURSE_NOT_FOUND', 'Curso no encontrado'],
  [
    'LEARNER_NOT_FOUND',
    'learner no encontrado — debe activar su cuenta primero',
  ],
]);

// Server-only (no NEXT_PUBLIC_), read inside the call. Unset = fail closed,
// before any Convex call. Convex checks the account and its stored role.
const getCredentials = (session: SessionPayload) => {
  const serverSecret = process.env.SERVER_ACTION_SECRET;
  if (!serverSecret) {
    throw new Error('SERVER_ACTION_SECRET is not set');
  }
  return { userId: session.userId, serverSecret };
};

export const updateCoursePricing = async (
  courseId: string,
  input: { priceUsd: number; isPurchasable: boolean }
): Promise<{ success: true } | ActionFailure> =>
  runAction('Update pricing', PRICING_FAILURE, MESSAGES, async (session) => {
    const { priceUsd, isPurchasable } = fieldsOf(input);
    if (
      !isFilledString(courseId) ||
      typeof priceUsd !== 'number' ||
      !Number.isFinite(priceUsd) ||
      typeof isPurchasable !== 'boolean'
    ) {
      return actionFailure(PRICING_FAILURE);
    }
    // Same rules as the Convex mutation.
    if (isPurchasable && !(priceUsd > 0)) {
      return actionFailure(
        'El precio debe ser mayor a 0 para habilitar la compra del curso'
      );
    }
    if (priceUsd < 0) {
      return actionFailure('El precio no puede ser negativo');
    }

    await convex.mutation(api.lms.courses.updateCoursePricing, {
      id: courseId as Id<'lmsCourses'>,
      priceUsd,
      isPurchasable,
      ...getCredentials(session),
    });
    return { success: true };
  });

export const issueEnrollment = async (
  courseId: string,
  learnerEmail: string
): Promise<
  { success: true; email: string; alreadyEnrolled: boolean } | ActionFailure
> =>
  runAction('Issue access', ENROLLMENT_FAILURE, MESSAGES, async (session) => {
    if (!isFilledString(courseId) || !isFilledString(learnerEmail)) {
      return actionFailure(ENROLLMENT_FAILURE);
    }

    const result = await convex.mutation(api.lms.enrollments.issueEnrollment, {
      courseId: courseId as Id<'lmsCourses'>,
      learnerEmail,
      ...getCredentials(session),
    });
    return {
      success: true,
      email: result.customer.email,
      alreadyEnrolled: result.alreadyEnrolled,
    };
  });
