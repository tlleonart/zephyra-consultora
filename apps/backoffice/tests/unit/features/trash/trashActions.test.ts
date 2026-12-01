/**
 * Server actions de la papelera.
 *
 *  - Sin sesión válida o sin SERVER_ACTION_SECRET no hay llamada a Convex.
 *  - La cuenta que actúa sale de la sesión y nunca de un argumento.
 *  - Los argumentos se validan en tiempo de ejecución.
 *  - Ni la respuesta ni el registro llevan el secreto o el detalle del error.
 *
 * La sesión es real (token firmado con jose); solo se simulan next/headers y
 * el cliente de Convex. La pantalla se revisa por código fuente: este
 * workspace corre los tests en `node`, sin DOM.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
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
  deleteTrashItem,
  listTrash,
  restoreTrashItem,
} from '@/features/trash/actions/trash';

type Action = (
  ...args: unknown[]
) => Promise<{ success: boolean; error?: string }>;

const SECRET = process.env.SERVER_ACTION_SECRET as string;
const SESSION_USER = 'session-user-id';
const OTHER_USER = 'other-user-id';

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

const ACTIONS: Array<[string, Action, unknown[]]> = [
  ['listTrash', listTrash as Action, []],
  ['restoreTrashItem', restoreTrashItem as Action, ['blogPosts', 'post-1']],
  ['deleteTrashItem', deleteTrashItem as Action, ['blogPosts', 'post-1']],
];

const consoleError = vi.spyOn(console, 'error');

const expectNoConvexCall = () => {
  expect(query).not.toHaveBeenCalled();
  expect(mutation).not.toHaveBeenCalled();
};

beforeEach(async () => {
  query.mockReset().mockResolvedValue([]);
  mutation.mockReset().mockResolvedValue(null);
  consoleError.mockReset().mockImplementation(() => {});
  await signIn();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(ACTIONS)('%s', (_name, action, args) => {
  it('sin cookie de sesión no llama a Convex', async () => {
    cookie.value = undefined;
    const res = await action(...args);
    expect(res.success).toBe(false);
    expect(res.error).toBeTruthy();
    expectNoConvexCall();
  });

  it('con una firma ajena o una sesión vencida no llama a Convex', async () => {
    const now = Math.floor(Date.now() / 1000);
    const tokens = [
      await signToken('otra-clave', now + 600),
      await signToken(process.env.SESSION_SECRET as string, now - 600),
      'no-es-un-token',
    ];
    for (const token of tokens) {
      cookie.value = token;
      expect((await action(...args)).success).toBe(false);
    }
    expectNoConvexCall();
  });

  it.each([undefined, ''])(
    'con SERVER_ACTION_SECRET = %j no llama a Convex',
    async (value) => {
      vi.stubEnv('SERVER_ACTION_SECRET', value);
      const res = await action(...args);
      expect(res.success).toBe(false);
      expect(res.error).not.toContain('SERVER_ACTION_SECRET');
      expectNoConvexCall();
    }
  );

  it('manda el id de la sesión y el secreto, aunque reciba otro id', async () => {
    const extra = {
      userId: OTHER_USER,
      adminUserId: OTHER_USER,
      serverSecret: 'otro',
    };
    const res = await action(...args, extra, OTHER_USER);
    expect(res.success).toBe(true);

    const calls = [...query.mock.calls, ...mutation.mock.calls];
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({
      ...(args.length ? { entityType: args[0], entityId: args[1] } : {}),
      userId: SESSION_USER,
      serverSecret: SECRET,
    });
    expect(JSON.stringify(res)).not.toContain(SECRET);
    expect(JSON.stringify(res)).not.toContain(SESSION_USER);
  });

  it('si Convex falla, responde un error genérico y registra sin datos', async () => {
    const failure = new Error(
      `[Request ID: abc123] Server Error: detalle interno {"userId":"${SESSION_USER}","serverSecret":"${SECRET}"}`
    );
    query.mockRejectedValue(failure);
    mutation.mockRejectedValue(failure);

    const res = await action(...args);
    expect(res.success).toBe(false);
    for (const text of [SECRET, SESSION_USER, 'detalle interno', 'abc123']) {
      expect(JSON.stringify(res)).not.toContain(text);
    }

    expect(consoleError).toHaveBeenCalledTimes(1);
    const output = consoleError.mock.calls[0];
    expect(output.every((part) => typeof part === 'string')).toBe(true);
    expect(output.join(' ')).toContain('abc123');
    for (const text of [SECRET, SESSION_USER, 'detalle interno']) {
      expect(output.join(' ')).not.toContain(text);
    }
  });
});

describe('listTrash', () => {
  it('devuelve los elementos de trash.list', async () => {
    const items = [
      {
        _id: 'p1',
        entityType: 'blogPosts',
        name: 'Nota',
        deletedAt: 1,
        deletedByName: 'Ana',
      },
    ];
    query.mockResolvedValue(items);
    expect(await listTrash()).toEqual({ success: true, items });
    expect(getFunctionName(query.mock.calls[0][0])).toBe('trash:list');
  });
});

describe.each([
  ['restoreTrashItem', restoreTrashItem as Action, 'trash:restore'],
  ['deleteTrashItem', deleteTrashItem as Action, 'trash:permanentDelete'],
])('%s: argumentos y permisos', (_name, action, functionName) => {
  it(`llama a ${functionName}`, async () => {
    await action('clients', 'client-1');
    expect(getFunctionName(mutation.mock.calls[0][0])).toBe(functionName);
  });

  const INVALID: Array<[unknown, unknown]> = [
    ['lmsCourses', 'id-1'],
    ['', 'id-1'],
    ['toString', 'id-1'],
    [undefined, 'id-1'],
    [['blogPosts'], 'id-1'],
    ['blogPosts', ''],
    ['blogPosts', '   '],
    ['blogPosts', undefined],
    ['blogPosts', 7],
    ['blogPosts', { id: 'id-1' }],
  ];

  it.each(INVALID)(
    'rechaza (%j, %j) sin llamar a Convex',
    async (entityType, entityId) => {
      const res = await action(entityType, entityId);
      expect(res.success).toBe(false);
      expectNoConvexCall();
    }
  );

  it('una cuenta admin recibe un mensaje claro para las cuentas del panel', async () => {
    await signIn('admin');
    expect(await action('adminUsers', 'account-1')).toEqual({
      success: false,
      error:
        'Solo los superadministradores pueden gestionar cuentas de administradores',
    });
    expectNoConvexCall();
  });

  it('una cuenta admin gestiona el contenido y una superadmin, las cuentas', async () => {
    await signIn('admin');
    expect((await action('services', 'service-1')).success).toBe(true);
    await signIn('superadmin');
    expect((await action('adminUsers', 'account-1')).success).toBe(true);
    expect(mutation).toHaveBeenCalledTimes(2);
  });
});

describe('TrashList usa las actions', () => {
  const source = fs.readFileSync(
    path.resolve(
      __dirname,
      '../../../../src/features/trash/components/TrashList/TrashList.tsx'
    ),
    'utf8'
  );

  it('no llama a Convex desde el navegador', () => {
    expect(source).not.toMatch(
      /convex\/(react|browser)|@zephyra\/convex|api\.trash/
    );
    expect(source).toContain('/actions/trash');
  });

  it('recarga la lista después de restaurar y de eliminar', () => {
    for (const call of ['restoreTrashItem', 'deleteTrashItem']) {
      expect(source).toMatch(
        new RegExp(
          `await ${call}\\([^;]*\\);(?:(?!catch)[\\s\\S])*?await loadItems\\(\\)`
        )
      );
    }
  });
});
