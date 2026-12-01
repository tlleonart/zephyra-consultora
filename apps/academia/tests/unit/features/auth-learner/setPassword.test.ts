/**
 * Server action setLearnerPassword.
 *
 *  - La alumna sale de la sesión y nunca de un argumento.
 *  - Sin sesión, sin SERVER_ACTION_SECRET o con una contraseña que no cumple
 *    las reglas no hay llamada a Convex.
 *  - Ni la respuesta ni el registro llevan el secreto, la contraseña o el
 *    detalle del error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';

const { mutation, cookie } = vi.hoisted(() => ({
  mutation: vi.fn(),
  cookie: { value: undefined as string | undefined },
}));
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    mutation = mutation;
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'session-learner' && cookie.value
        ? { value: cookie.value }
        : undefined,
  }),
}));

import { createLearnerSession } from '@/features/auth-learner/lib/session';
import { setLearnerPassword } from '@/features/auth-learner/actions/set-password';

type Action = (
  ...args: unknown[]
) => Promise<{ success: boolean; error?: string }>;
const action = setLearnerPassword as Action;

const SECRET = process.env.SERVER_ACTION_SECRET as string;
const LEARNER = 'session-learner-id';
const PASSWORD = 'clave-de-prueba-1';
const GENERIC_ERROR = 'No se pudo actualizar la contraseña';

const consoleError = vi.spyOn(console, 'error');

beforeEach(async () => {
  mutation.mockReset().mockResolvedValue({ ok: true });
  consoleError.mockReset().mockImplementation(() => {});
  cookie.value = await createLearnerSession({
    _id: LEARNER as never,
    email: 'alumna@zephyra.test',
    type: 'individual',
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('setLearnerPassword', () => {
  it('manda la alumna de la sesión y el secreto, aunque reciba otro id', async () => {
    const extra = { learnerId: 'otra', serverSecret: 'otro' };
    expect(await action(PASSWORD, extra, 'otra')).toEqual({ success: true });
    expect(mutation).toHaveBeenCalledTimes(1);
    const [reference, payload] = mutation.mock.calls[0];
    expect(getFunctionName(reference)).toBe('lms/auth:setLearnerPassword');
    expect(payload).toStrictEqual({
      learnerId: LEARNER,
      password: PASSWORD,
      serverSecret: SECRET,
    });
  });

  it.each([undefined, 'no-es-un-token'])(
    'con la cookie %j no llama a Convex',
    async (value) => {
      cookie.value = value;
      expect(await action(PASSWORD)).toEqual({
        success: false,
        error: 'sesión inválida',
      });
      expect(mutation).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, ''])(
    'con SERVER_ACTION_SECRET = %j no llama a Convex',
    async (value) => {
      vi.stubEnv('SERVER_ACTION_SECRET', value);
      expect(await action(PASSWORD)).toEqual({
        success: false,
        error: GENERIC_ERROR,
      });
      expect(mutation).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['a!1', 'La contraseña debe tener al menos 8 caracteres'],
    [
      'SoloLetras1',
      'La contraseña debe incluir al menos un carácter no alfanumérico',
    ],
    [undefined, GENERIC_ERROR],
    [{ length: 20 }, GENERIC_ERROR],
    [['clave-de-prueba-1'], GENERIC_ERROR],
  ])('con %j no llama a Convex: %s', async (password, error) => {
    expect(await action(password)).toEqual({ success: false, error });
    expect(mutation).not.toHaveBeenCalled();
  });

  it.each([
    [
      'ArgumentValidationError',
      `[Request ID: abc123] Server Error\nArgumentValidationError: detalle interno {learnerId: "${LEARNER}", password: "${PASSWORD}", serverSecret: "${SECRET}"}`,
    ],
    [
      'AuthError',
      `[Request ID: abc123] Server Error\nUncaught AuthError: detalle interno ${SECRET}`,
    ],
  ])('si Convex falla con %s, responde genérico y registra sin datos', async (_case, message) => {
    mutation.mockRejectedValue(new Error(message));
    expect(await action(PASSWORD)).toEqual({
      success: false,
      error: GENERIC_ERROR,
    });

    expect(consoleError).toHaveBeenCalledTimes(1);
    const output = consoleError.mock.calls[0];
    expect(output.every((part) => typeof part === 'string')).toBe(true);
    expect(output.join(' ')).toContain('abc123');
    for (const text of [SECRET, PASSWORD, LEARNER, 'detalle interno']) {
      expect(output.join(' ')).not.toContain(text);
    }
  });

  it('es el único lugar de la app que llama a la función de Convex', () => {
    const SRC = path.resolve(__dirname, '../../../../src');
    const callers = fs
      .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        fs
          .readFileSync(path.join(SRC, file), 'utf8')
          .includes('api.lms.auth.setLearnerPassword')
      )
      .map((file) => file.split(path.sep).join('/'));
    expect(callers).toEqual(['features/auth-learner/actions/set-password.ts']);
  });
});
