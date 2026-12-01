/**
 * Server actions de cuentas del panel, precio de un curso y alta a un curso.
 *
 *  - Sin sesión válida o sin SERVER_ACTION_SECRET no hay llamada a Convex.
 *  - La cuenta que actúa sale de la sesión y nunca de un argumento.
 *  - Los argumentos se validan en tiempo de ejecución y se arman campo por
 *    campo.
 *  - Ni la respuesta ni el registro llevan el secreto, contraseñas o el
 *    detalle del error.
 *
 * Mismo patrón que trash/trashActions.test.ts: sesión real, con next/headers y
 * el cliente de Convex simulados. Las pantallas se revisan por código fuente.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { SignJWT } from 'jose';

const { query, mutation, cookie } = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  cookie: { value: undefined as string | undefined },
}));
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    query = query;
    mutation = mutation;
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'session' && cookie.value ? { value: cookie.value } : undefined,
  }),
}));

import { createSession } from '@/features/auth/lib/session';
import {
  issueEnrollment,
  updateCoursePricing,
} from '@/features/lms/actions/courses';
import {
  createAdminUser,
  getAdminUser,
  listAdminUsers,
  removeAdminUser,
  updateAdminUser,
} from '@/features/users/actions/users';

type Action = (
  ...args: unknown[]
) => Promise<Record<string, unknown> & { success: boolean; error?: string }>;

const SECRET = process.env.SERVER_ACTION_SECRET as string;
const SESSION_USER = 'session-user-id';
const OTHER_USER = 'other-user-id';
const PASSWORD = 'clave-de-prueba-1';
const HASH = 'hash-guardado';

const NEW_USER = {
  email: 'nueva@zephyra.test',
  name: 'Nueva',
  password: PASSWORD,
  role: 'admin',
};
const CHANGES = { ...NEW_USER, isActive: false };
const PRICING = { priceUsd: 25, isPurchasable: true };

const USER = {
  _id: 'user-1',
  name: 'Ana',
  email: 'ana@zephyra.test',
  role: 'admin',
  isActive: true,
  createdAt: 1,
  lastLoginAt: 2,
};
const STORED_USER = {
  ...USER,
  _creationTime: 1,
  passwordHash: HASH,
  deletedBy: OTHER_USER,
};

const ENROLLMENT = {
  enrollmentId: 'enrollment-1',
  customer: { _id: 'customer-1', email: 'alumna@zephyra.test' },
  alreadyEnrolled: false,
};

interface Case {
  name: string;
  action: Action;
  args: unknown[];
  convexName: string;
  /** Lo que tiene que recibir Convex, además de las credenciales. */
  sent: Record<string, unknown>;
  reply: unknown;
  result: Record<string, unknown>;
}

const CASES: Case[] = [
  {
    name: 'listAdminUsers',
    action: listAdminUsers as Action,
    args: [],
    convexName: 'adminUsers:list',
    sent: {},
    reply: [STORED_USER],
    result: { users: [USER] },
  },
  {
    name: 'getAdminUser',
    action: getAdminUser as Action,
    args: ['user-1'],
    convexName: 'adminUsers:getById',
    sent: { targetId: 'user-1' },
    reply: STORED_USER,
    result: { user: USER },
  },
  {
    name: 'createAdminUser',
    action: createAdminUser as Action,
    args: [NEW_USER],
    convexName: 'adminUsers:create',
    sent: NEW_USER,
    reply: 'user-2',
    result: {},
  },
  {
    name: 'updateAdminUser',
    action: updateAdminUser as Action,
    args: ['user-1', CHANGES],
    convexName: 'adminUsers:update',
    sent: { targetId: 'user-1', ...CHANGES },
    reply: null,
    result: {},
  },
  {
    name: 'removeAdminUser',
    action: removeAdminUser as Action,
    args: ['user-1'],
    convexName: 'adminUsers:remove',
    sent: { targetId: 'user-1' },
    reply: null,
    result: {},
  },
  {
    name: 'updateCoursePricing',
    action: updateCoursePricing as Action,
    args: ['course-1', PRICING],
    convexName: 'lms/courses:updateCoursePricing',
    sent: { id: 'course-1', ...PRICING },
    reply: null,
    result: {},
  },
  {
    name: 'issueEnrollment',
    action: issueEnrollment as Action,
    args: ['course-1', 'alumna@zephyra.test'],
    convexName: 'lms/enrollments:issueEnrollment',
    sent: { courseId: 'course-1', learnerEmail: 'alumna@zephyra.test' },
    reply: ENROLLMENT,
    result: { email: 'alumna@zephyra.test', alreadyEnrolled: false },
  },
];

const actionOf = (name: string) =>
  CASES.find((testCase) => testCase.name === name)!.action;

const signIn = async (role: 'superadmin' | 'admin' = 'superadmin') => {
  cookie.value = await createSession({
    _id: SESSION_USER as never,
    email: 'ana@zephyra.test',
    name: 'Ana',
    role,
  });
};

const signToken = (secret: string, exp: number) =>
  new SignJWT({ userId: SESSION_USER, role: 'superadmin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(secret));

const consoleError = vi.spyOn(console, 'error');

const replyWith = (value: unknown) => {
  query.mockResolvedValue(value);
  mutation.mockResolvedValue(value);
};

const failWith = (error: unknown) => {
  query.mockRejectedValue(error);
  mutation.mockRejectedValue(error);
};

const convexCalls = () => [...query.mock.calls, ...mutation.mock.calls];

beforeEach(async () => {
  query.mockReset();
  mutation.mockReset();
  consoleError.mockReset().mockImplementation(() => {});
  await signIn();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(CASES)(
  '$name',
  ({ action, args, convexName, sent, reply, result }) => {
    beforeEach(() => replyWith(reply));

    it('sin cookie de sesión no llama a Convex', async () => {
      cookie.value = undefined;
      const res = await action(...args);
      expect(res).toEqual({
        success: false,
        error: 'Tu sesión venció. Vuelve a iniciar sesión',
      });
      expect(convexCalls()).toEqual([]);
    });

    it('con una firma ajena o una sesión vencida no llama a Convex', async () => {
      const now = Math.floor(Date.now() / 1000);
      for (const token of [
        await signToken('otra-clave', now + 600),
        await signToken(process.env.SESSION_SECRET as string, now - 600),
        'no-es-un-token',
      ]) {
        cookie.value = token;
        expect((await action(...args)).success).toBe(false);
      }
      expect(convexCalls()).toEqual([]);
    });

    it.each([undefined, ''])(
      'con SERVER_ACTION_SECRET = %j no llama a Convex',
      async (value) => {
        vi.stubEnv('SERVER_ACTION_SECRET', value);
        const res = await action(...args);
        expect(res.success).toBe(false);
        expect(JSON.stringify(res)).not.toContain('SERVER_ACTION_SECRET');
        expect(convexCalls()).toEqual([]);
      }
    );

    it('manda la sesión, el secreto y solo los campos previstos', async () => {
      const extra = {
        userId: OTHER_USER,
        adminUserId: OTHER_USER,
        serverSecret: 'otro',
        passwordHash: HASH,
        deletedAt: 1,
      };
      const withExtra = args.map((arg) =>
        typeof arg === 'object' ? { ...arg, ...extra } : arg
      );
      const res = await action(...withExtra, extra, OTHER_USER);

      expect(res).toEqual({ success: true, ...result });
      expect(convexCalls()).toHaveLength(1);
      const [reference, payload] = convexCalls()[0];
      expect(getFunctionName(reference)).toBe(convexName);
      expect(payload).toStrictEqual({
        ...sent,
        userId: SESSION_USER,
        serverSecret: SECRET,
      });
      for (const text of [SECRET, SESSION_USER, OTHER_USER, HASH, PASSWORD]) {
        expect(JSON.stringify(res)).not.toContain(text);
      }
      expect(consoleError).not.toHaveBeenCalled();
    });

    it('una cuenta admin llega a Convex, que decide por el rol guardado', async () => {
      await signIn('admin');
      await action(...args);
      expect(convexCalls()).toHaveLength(1);
      expect(convexCalls()[0][1].userId).toBe(SESSION_USER);
    });

    it.each([
      [
        'un error de Convex',
        (text: string) => new Error(`[Request ID: abc123] Server Error: ${text}`),
        'abc123',
      ],
      [
        'un error con un código que no se espera',
        (text: string) => new ConvexError({ code: text, message: text }),
        'ConvexError',
      ],
      ['algo que no es un error', (text: string) => text, 'unknown'],
    ])(
      'con %s responde un texto genérico y registra sin datos',
      async (_case, build, logged) => {
        const detail = `detalle interno {"userId":"${SESSION_USER}","serverSecret":"${SECRET}","password":"${PASSWORD}"}`;
        failWith(build(detail));

        const res = await action(...args);
        expect(res.success).toBe(false);
        expect(res.error).toMatch(/^Error al /);

        expect(consoleError).toHaveBeenCalledTimes(1);
        const output = consoleError.mock.calls[0];
        expect(output.every((part) => typeof part === 'string')).toBe(true);
        expect(output.join(' ')).toContain(logged);
        for (const text of [SECRET, SESSION_USER, PASSWORD, 'detalle interno']) {
          expect(JSON.stringify(res)).not.toContain(text);
          expect(output.join(' ')).not.toContain(text);
        }
      }
    );
  }
);

describe('argumentos inválidos', () => {
  const BAD_IDS = [undefined, null, '', '   ', 7, {}, ['user-1']];
  const BAD_OBJECTS = [undefined, null, 'texto', 7, [], {}];

  const INVALID: Array<[string, unknown[]]> = [
    ...BAD_IDS.flatMap((id): Array<[string, unknown[]]> => [
      ['getAdminUser', [id]],
      ['updateAdminUser', [id, CHANGES]],
      ['removeAdminUser', [id]],
      ['updateCoursePricing', [id, PRICING]],
      ['issueEnrollment', [id, 'alumna@zephyra.test']],
    ]),
    ...BAD_OBJECTS.flatMap((input): Array<[string, unknown[]]> => [
      ['createAdminUser', [input]],
      ['updateCoursePricing', ['course-1', input]],
    ]),
    ...[undefined, null, 'texto', 7].map((input): [string, unknown[]] => [
      'updateAdminUser',
      ['user-1', input],
    ]),
    ...[
      { email: undefined },
      { email: 'sin-arroba' },
      { email: ['a@b.com'] },
      { name: ' ' },
      { name: 7 },
      { password: undefined },
      { password: '' },
      { password: '1234567' },
      { password: { length: 20 } },
      { role: undefined },
      { role: 'owner' },
      { role: ['admin'] },
    ].map((change): [string, unknown[]] => [
      'createAdminUser',
      [{ ...NEW_USER, ...change }],
    ]),
    ...[
      { email: '' },
      { email: 'sin-arroba' },
      { email: null },
      { name: ' ' },
      { name: {} },
      { password: '1234567' },
      { password: 12345678 },
      { role: 'owner' },
      { role: null },
      { isActive: 'false' },
      { isActive: null },
    ].map((change): [string, unknown[]] => [
      'updateAdminUser',
      ['user-1', change],
    ]),
    ...[
      { priceUsd: '25' },
      { priceUsd: NaN },
      { priceUsd: Infinity },
      { priceUsd: -1, isPurchasable: false },
      { priceUsd: 0, isPurchasable: true },
      { isPurchasable: 'true' },
      { isPurchasable: undefined },
    ].map((change): [string, unknown[]] => [
      'updateCoursePricing',
      ['course-1', { ...PRICING, ...change }],
    ]),
    ...[undefined, null, '', ' ', 7, {}].map((email): [string, unknown[]] => [
      'issueEnrollment',
      ['course-1', email],
    ]),
  ];

  it.each(INVALID)('%s(...%j) no llama a Convex', async (name, args) => {
    const res = await actionOf(name)(...args);
    expect(res.success).toBe(false);
    expect(res.error).toBeTruthy();
    expect(convexCalls()).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('mensajes para la pantalla', () => {
  it.each<[string, unknown[], string]>([
    [
      'createAdminUser',
      [{ ...NEW_USER, name: '' }],
      'El nombre es requerido',
    ],
    [
      'createAdminUser',
      [{ ...NEW_USER, email: 'sin-arroba' }],
      'Ingresa un email válido',
    ],
    [
      'createAdminUser',
      [{ ...NEW_USER, password: '1234567' }],
      'La contraseña debe tener al menos 8 caracteres',
    ],
    [
      'updateAdminUser',
      ['user-1', { password: '1234567' }],
      'La contraseña debe tener al menos 8 caracteres',
    ],
    [
      'updateAdminUser',
      [SESSION_USER, { role: 'admin' }],
      'No puedes cambiar tu propio rol',
    ],
    ['removeAdminUser', [SESSION_USER], 'No puedes eliminarte a ti mismo'],
    [
      'updateCoursePricing',
      ['course-1', { priceUsd: 0, isPurchasable: true }],
      'El precio debe ser mayor a 0 para habilitar la compra del curso',
    ],
    [
      'updateCoursePricing',
      ['course-1', { priceUsd: -1, isPurchasable: false }],
      'El precio no puede ser negativo',
    ],
  ])('%s(...%j) sin llamar a Convex: %s', async (name, args, error) => {
    expect(await actionOf(name)(...args)).toEqual({ success: false, error });
    expect(convexCalls()).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['createAdminUser', 'EMAIL_TAKEN', 'Ya existe un usuario con este email'],
    ['updateAdminUser', 'EMAIL_TAKEN', 'Ya existe un usuario con este email'],
    ['updateAdminUser', 'USER_NOT_FOUND', 'Usuario no encontrado'],
    ['removeAdminUser', 'USER_NOT_FOUND', 'Usuario no encontrado'],
    ['updateCoursePricing', 'COURSE_NOT_FOUND', 'Curso no encontrado'],
    ['issueEnrollment', 'COURSE_NOT_FOUND', 'Curso no encontrado'],
    [
      'issueEnrollment',
      'LEARNER_NOT_FOUND',
      'learner no encontrado — debe activar su cuenta primero',
    ],
  ])('%s con el código %s: %s', async (name, code, error) => {
    const { args } = CASES.find((testCase) => testCase.name === name)!;
    // El texto llega tapado en producción: solo cuenta el código.
    failWith(Object.assign(new ConvexError({ code }), { message: 'Server Error' }));
    expect(await actionOf(name)(...args)).toEqual({ success: false, error });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('resultados', () => {
  it('updateAdminUser no manda los campos que no cambian', async () => {
    replyWith(null);
    await actionOf('updateAdminUser')('user-1', { isActive: true });
    expect(mutation.mock.calls[0][1]).toEqual({
      targetId: 'user-1',
      isActive: true,
      userId: SESSION_USER,
      serverSecret: SECRET,
    });
  });

  it('una contraseña vacía al editar deja la actual', async () => {
    replyWith(null);
    const res = await actionOf('updateAdminUser')('user-1', {
      name: 'Ana',
      password: '',
    });
    expect(res.success).toBe(true);
    expect(mutation.mock.calls[0][1].password).toBeUndefined();
  });

  it('una cuenta puede editar su nombre y seguir siendo superadmin', async () => {
    replyWith(null);
    const res = await actionOf('updateAdminUser')(SESSION_USER, {
      name: 'Ana',
      role: 'superadmin',
    });
    expect(res).toEqual({ success: true });
  });

  it('getAdminUser devuelve null si la cuenta no existe', async () => {
    replyWith(null);
    expect(await getAdminUser('user-9')).toEqual({ success: true, user: null });
  });

  it('issueEnrollment informa si ya tenía acceso', async () => {
    replyWith({ ...ENROLLMENT, alreadyEnrolled: true });
    expect(await issueEnrollment('course-1', 'alumna@zephyra.test')).toEqual({
      success: true,
      email: 'alumna@zephyra.test',
      alreadyEnrolled: true,
    });
  });
});

describe('las pantallas usan las actions', () => {
  const SRC = path.resolve(__dirname, '../../../src');
  const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8');
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });

  it('solo las actions nombran las siete funciones de Convex', () => {
    const callers = walk(SRC)
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /api\.adminUsers\.(list|getById|create|update|remove)\b|api\.lms\.(courses\.updateCoursePricing|enrollments\.issueEnrollment)\b/.test(
          fs.readFileSync(file, 'utf8')
        )
      )
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'));
    expect(callers.sort()).toEqual([
      'features/lms/actions/courses.ts',
      'features/users/actions/users.ts',
    ]);
  });

  it.each([
    'features/users/components/UserList/UserList.tsx',
    'features/users/components/UserForm/UserForm.tsx',
    'app/(dashboard)/admin/users/[id]/edit/EditUserContent.tsx',
  ])('%s no llama a Convex desde el navegador', (file) => {
    expect(read(file)).not.toMatch(/convex\/(react|browser)|_generated\/api/);
    expect(read(file)).toContain('/actions/users');
  });

  it('el listado se recarga después de cada cambio y descarta respuestas viejas', () => {
    const source = read('features/users/components/UserList/UserList.tsx');
    for (const call of ['removeAdminUser', 'updateAdminUser']) {
      expect(source).toMatch(
        new RegExp(
          `await ${call}\\([^;]*\\);(?:(?!catch)[\\s\\S])*?await loadUsers\\(\\)`
        )
      );
    }
    expect(source).toMatch(/if \(load !== latestLoad\.current\) return;/);
  });
});
