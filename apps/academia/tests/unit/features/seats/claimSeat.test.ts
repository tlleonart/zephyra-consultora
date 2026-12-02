/**
 * E4 — claimSeat server action (claim + session mint + slug resolution).
 *
 * Pins: a successful claim mints the org_learner session cookie and resolves the
 * enrolled course slug so the landing routes into the player; a replay surfaces
 * alreadyClaimed; a thrown error (over-claim / burned token) is surfaced.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConvexError } from 'convex/values';

const { mutation, query } = vi.hoisted(() => ({
  mutation: vi.fn(),
  query: vi.fn(),
}));
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    mutation = mutation;
    query = query;
  },
}));

const createLearnerSession = vi.fn();
const setLearnerSessionCookie = vi.fn();
vi.mock('@/features/auth-learner/lib/session', () => ({
  createLearnerSession: (...a: unknown[]) => createLearnerSession(...a),
  setLearnerSessionCookie: (...a: unknown[]) => setLearnerSessionCookie(...a),
}));

import { claimSeat } from '@/features/seats/actions/claim-seat';

const ARGS = {
  token: 'RAW',
  claimRequestId: 'CR_1',
  organizationId: 'org_1' as never,
  seatPackId: 'pack_1' as never,
  employeeEmail: 'empleado@empresa.com',
};

describe('claimSeat action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createLearnerSession.mockResolvedValue('SIGNED_JWT');
  });

  it('mints the org_learner session and resolves the course slug on a fresh claim', async () => {
    mutation.mockResolvedValueOnce({
      seatId: 'seat_1',
      enrollmentId: 'enr_1',
      learnerId: 'cust_emp',
      alreadyClaimed: false,
    });
    // listMyEnrollments → courses.listPublished
    query.mockResolvedValueOnce([{ _id: 'enr_1', courseId: 'course_1', status: 'active' }]);
    query.mockResolvedValueOnce([{ _id: 'course_1', title: 'Curso DEI', slug: 'dei' }]);

    const result = await claimSeat(ARGS);

    expect(result).toEqual({ success: true, alreadyClaimed: false, courseSlug: 'dei' });
    expect(createLearnerSession).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'cust_emp', type: 'org_learner', organizationId: 'org_1' })
    );
    expect(setLearnerSessionCookie).toHaveBeenCalledWith('SIGNED_JWT');
  });

  it('returns alreadyClaimed on an idempotent replay', async () => {
    mutation.mockResolvedValueOnce({
      seatId: 'seat_1',
      enrollmentId: 'enr_1',
      learnerId: 'cust_emp',
      alreadyClaimed: true,
    });
    query.mockResolvedValueOnce([{ _id: 'enr_1', courseId: 'course_1', status: 'active' }]);
    query.mockResolvedValueOnce([{ _id: 'course_1', title: 'Curso DEI', slug: 'dei' }]);

    const result = await claimSeat(ARGS);
    expect(result.success).toBe(true);
    expect(result.alreadyClaimed).toBe(true);
  });

  it('surfaces a thrown over-claim error and does not mint a session', async () => {
    mutation.mockRejectedValueOnce(
      new Error('[CONVEX] no hay asientos disponibles en el pack')
    );
    const result = await claimSeat(ARGS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/no hay asientos disponibles/i);
    expect(setLearnerSessionCookie).not.toHaveBeenCalled();
  });

  it('un reintento rechazado ofrece el ingreso y no toca la sesión', async () => {
    // El texto llega tapado en producción: solo cuenta el código.
    mutation.mockRejectedValueOnce(
      Object.assign(new ConvexError({ code: 'CLAIM_RETRY_REJECTED' }), {
        message: '[Request ID: abc123] Server Error',
      })
    );
    const result = await claimSeat(ARGS);
    expect(result).toEqual({
      success: false,
      offerSignIn: true,
      error:
        'No pudimos activar tu acceso con este link. Si ya lo activaste, ingresá con tu email.',
    });
    expect(createLearnerSession).not.toHaveBeenCalled();
    expect(setLearnerSessionCookie).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('los demás errores quedan como estaban', async () => {
    for (const error of [
      new Error('[CONVEX] esta invitación ya fue usada'),
      Object.assign(new ConvexError({ code: 'OTRO' }), {
        message: 'esta invitación ya fue usada',
      }),
    ]) {
      mutation.mockRejectedValueOnce(error);
      expect(await claimSeat(ARGS)).toEqual({
        success: false,
        error: 'esta invitación ya fue usada',
      });
    }
    expect(setLearnerSessionCookie).not.toHaveBeenCalled();
  });

  it('la action no borra ni lee la sesión, y la pantalla enlaza el ingreso', () => {
    const FEATURE = path.resolve(__dirname, '../../../../src/features/seats');
    const read = (file: string) =>
      fs.readFileSync(path.join(FEATURE, file), 'utf8');
    expect(read('actions/claim-seat.ts')).not.toMatch(
      /clearLearnerSessionCookie|getLearnerSession|cookies\(/
    );
    expect(read('components/ClaimContent/ClaimContent.tsx')).toMatch(
      /phase\.offerSignIn \? \(\s*<Link href="\/cursos\/auth\/signin"/
    );
  });

  it('rejects an empty email before calling the backend', async () => {
    const result = await claimSeat({ ...ARGS, employeeEmail: '  ' });
    expect(result.success).toBe(false);
    expect(mutation).not.toHaveBeenCalled();
  });
});
