/**
 * POST /api/send-mail — Vercel BotID (Basic level).
 *
 *  - bot -> 403, no mail, and it doesn't use up the IP's quota
 *  - person -> the mail is sent
 *  - BotID throws -> logged without personal data, and the other guards decide
 *  - client and server agree on route, method and checkLevel "basic"
 *
 * BotID and both mail providers are mocked: nothing leaves the machine.
 */
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { checkBotId, initBotId, resendSend, sendMail } = vi.hoisted(() => ({
  checkBotId: vi.fn(),
  initBotId: vi.fn(),
  resendSend: vi.fn(),
  sendMail: vi.fn(),
}));
vi.mock('botid/server', () => ({ checkBotId }));
vi.mock('botid/client/core', () => ({ initBotId }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: resendSend };
  },
}));
vi.mock('nodemailer', () => ({
  createTransport: () => ({ sendMail }),
}));

import * as route from '@/app/api/send-mail/route';

let ipCounter = 0;
const freshIp = () => `198.51.100.${++ipCounter}`;

const VALID = {
  name: 'Ana Prueba',
  email: 'ana.prueba@example.com',
  content: 'Hola, quiero consultar por un taller.',
};

const post = (body: unknown, ip = freshIp()) =>
  route.POST(
    new NextRequest('http://localhost/api/send-mail', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': ip },
      body: JSON.stringify(body),
    })
  );

const expectNoMail = () => {
  expect(resendSend).not.toHaveBeenCalled();
  expect(sendMail).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('RESEND_API_KEY', 're_test');
  checkBotId.mockResolvedValue({ isBot: false });
  resendSend.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  { provider: 'Resend', key: 're_test', used: resendSend, unused: sendMail },
  { provider: 'SMTP', key: '', used: sendMail, unused: resendSend },
])('BotID verdict with $provider', ({ key, used, unused }) => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', key);
  });

  it('bot: 403 and no mail', async () => {
    checkBotId.mockResolvedValue({ isBot: true });
    const res = await post(VALID);
    expect(res.status).toBe(403);
    expectNoMail();
  });

  it('person: the mail is sent', async () => {
    const res = await post(VALID);
    expect(res.status).toBe(200);
    expect(checkBotId).toHaveBeenCalledTimes(1);
    expect(used).toHaveBeenCalledTimes(1);
    expect(unused).not.toHaveBeenCalled();
  });

  it('BotID throws: the mail is still sent and the failure is logged', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    checkBotId.mockRejectedValue(new Error('BotID down'));
    const res = await post(VALID);
    expect(res.status).toBe(200);
    expect(used).toHaveBeenCalledTimes(1);
    expect(unused).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('BotID and the other guards', () => {
  it('rejected bots do not use up the quota of their IP', async () => {
    const ip = freshIp();
    checkBotId.mockResolvedValue({ isBot: true });
    for (let i = 0; i < 6; i++) {
      expect((await post(VALID, ip)).status).toBe(403);
    }
    expectNoMail();

    checkBotId.mockResolvedValue({ isBot: false });
    for (let i = 0; i < 5; i++) {
      expect((await post(VALID, ip)).status).toBe(200);
    }
    expect((await post(VALID, ip)).status).toBe(429);
    expect(resendSend).toHaveBeenCalledTimes(5);
  });

  it('a filled honeypot keeps its fake success even for a detected bot', async () => {
    checkBotId.mockResolvedValue({ isBot: true });
    const res = await post({ ...VALID, website: 'http://spam.example' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'Envio satisfactorio' });
    expectNoMail();
  });

  it('when BotID throws, the honeypot, the validations and the IP limit still apply', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    checkBotId.mockRejectedValue(new Error('BotID down'));

    expect((await post({ ...VALID, website: 'x' })).status).toBe(200);
    expect((await post({ ...VALID, email: 'no-arroba' })).status).toBe(400);
    expectNoMail();

    const ip = freshIp();
    for (let i = 0; i < 5; i++) {
      expect((await post(VALID, ip)).status).toBe(200);
    }
    expect((await post(VALID, ip)).status).toBe(429);
    expect(resendSend).toHaveBeenCalledTimes(5);
  });
});

describe('the BotID failure log carries no personal data', () => {
  const ip = '192.0.2.77';
  const leaky = `failed for ${JSON.stringify(VALID)} from ${ip}`;

  it.each([
    [
      'an Error with data in every field',
      Object.assign(new TypeError(leaky, { cause: { ...VALID, ip } }), {
        name: leaky,
        body: VALID,
        headers: { 'x-real-ip': ip },
      }),
      'TypeError',
    ],
    ['a thrown string', leaky, 'unknown'],
    ['a thrown object', { ...VALID, ip }, 'unknown'],
  ])('%s', async (_label, thrown, expectedKind) => {
    const spies = (['error', 'warn', 'log', 'info', 'debug'] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => {})
    );
    checkBotId.mockRejectedValue(thrown);

    expect((await post(VALID, ip)).status).toBe(200);
    expect(resendSend).toHaveBeenCalledTimes(1);

    const calls = spies.flatMap((spy) => spy.mock.calls);
    expect(calls).toEqual([
      [expect.stringContaining('BotID check failed'), expectedKind],
    ]);
    const logged = inspect(calls, { depth: null, showHidden: true });
    for (const value of [...Object.values(VALID), ip]) {
      expect(logged).not.toContain(value);
    }
  });
});

describe('client and server agree on the BotID setup', () => {
  it('both use "basic" on the route and method the form calls', async () => {
    await import('@/instrumentation-client');
    expect(initBotId.mock.calls).toEqual([
      [
        {
          protect: [
            {
              path: '/api/send-mail',
              method: 'POST',
              advancedOptions: { checkLevel: 'basic' },
            },
          ],
        },
      ],
    ]);
    const [protectedRoute] = initBotId.mock.calls[0][0].protect;

    // The server asks for the same level, from the POST handler that lives at
    // the protected path.
    await post(VALID);
    expect(checkBotId.mock.calls).toEqual([
      [{ advancedOptions: protectedRoute.advancedOptions }],
    ]);
    const handlerFile = path.resolve(
      __dirname,
      `../../src/app${protectedRoute.path}/route.ts`
    );
    expect(fs.readFileSync(handlerFile, 'utf8')).toContain('checkBotId(');
    expect(Object.keys(route)).toEqual([protectedRoute.method]);

    // The form calls that path with that method.
    const page = fs.readFileSync(
      path.resolve(__dirname, '../../src/app/(public)/contacto/page.tsx'),
      'utf8'
    );
    const call = page.match(/fetch\("([^"]+)",\s*\{\s*method: "([A-Z]+)"/);
    expect(call?.slice(1)).toEqual([protectedRoute.path, protectedRoute.method]);
  });
});
