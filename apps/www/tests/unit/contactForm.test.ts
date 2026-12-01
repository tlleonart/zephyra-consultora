/**
 * Contact form: what people see when a send fails, and when it works.
 *
 * This workspace has no DOM, so a small useState stand-in keeps the page's
 * state between calls to the component, and each test submits the form through
 * its own handlers. `fetch` is always a mock: nothing is ever sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const hooks = vi.hoisted(() => ({ state: [] as unknown[], cursor: 0 }));

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.state)) hooks.state[slot] = initial;
    const set = (next: unknown) => {
      hooks.state[slot] =
        typeof next === 'function' ? next(hooks.state[slot]) : next;
    };
    return [hooks.state[slot], set];
  },
}));

import ContactoPage from '@/app/(public)/contacto/page';

type Props = Record<string, unknown> & { children?: React.ReactNode };

const TYPED = {
  name: 'Ana Prueba',
  email: 'ana@example.com',
  company: 'Org Prueba',
  message: 'Hola, esto es una prueba',
};

const fetchMock = vi.fn();

const render = () => {
  hooks.cursor = 0;
  return ContactoPage();
};

/** Every host element of the page, in document order. */
const elements = (node: React.ReactNode): React.ReactElement<Props>[] =>
  React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<Props>(child)
      ? [child, ...elements(child.props.children)]
      : []
  );

const field = (name: string) =>
  elements(render()).find((el) => el.props.name === name);

const values = () =>
  Object.fromEntries(
    Object.keys(TYPED).map((name) => [name, field(name)?.props.value])
  );

const typeEverything = () => {
  for (const [name, value] of Object.entries(TYPED)) {
    const onChange = field(name)?.props.onChange as (e: unknown) => void;
    onChange({ target: { name, value } });
  }
};

const submit = () => {
  const form = elements(render()).find((el) => el.type === 'form');
  const onSubmit = form?.props.onSubmit as (e: unknown) => Promise<void>;
  return onSubmit({ preventDefault: () => {} });
};

const notice = () => {
  const alert = elements(render()).find((el) => el.props.role === 'alert');
  return alert ? renderToStaticMarkup(alert) : null;
};

const reply = (status: number) => new Response('{}', { status });

beforeEach(() => {
  hooks.state = [];
  fetchMock.mockReset();
  vi.stubGlobal('React', React);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('when the send fails', () => {
  it.each([
    ['400', () => Promise.resolve(reply(400))],
    ['403 (bot check)', () => Promise.resolve(reply(403))],
    ['429', () => Promise.resolve(reply(429))],
    ['500', () => Promise.resolve(reply(500))],
    ['fetch rejects', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('%s: offers the email and keeps every field', async (_label, respond) => {
    fetchMock.mockImplementation(respond);
    typeEverything();
    expect(notice()).toBeNull();

    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notice()).toContain('href="mailto:info@zephyraconsultora.com"');
    expect(notice()).toContain('>info@zephyraconsultora.com</a>');
    expect(values()).toEqual(TYPED);
  });

  it('a fetch that never settles: fails after 30 s and cancels the request', async () => {
    vi.useFakeTimers();
    fetchMock.mockReturnValue(new Promise(() => {}));
    typeEverything();
    const sending = submit();
    const { signal } = fetchMock.mock.calls[0][1] as { signal: AbortSignal };

    await vi.advanceTimersByTimeAsync(29_999);
    expect(notice()).toBeNull();
    expect(signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await sending;
    expect(notice()).toContain('href="mailto:info@zephyraconsultora.com"');
    expect(values()).toEqual(TYPED);
    expect(signal.aborted).toBe(true);
    const button = elements(render()).find((el) => el.props.type === 'submit');
    expect(button?.props.disabled).toBe(false);
  });

  it('a retry removes the notice while it sends', async () => {
    fetchMock.mockResolvedValueOnce(reply(500));
    typeEverything();
    await submit();
    expect(notice()).not.toBeNull();

    let finish: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    );
    const retry = submit();
    expect(notice()).toBeNull();

    finish(reply(403));
    await retry;
    expect(notice()).not.toBeNull();
    expect(values()).toEqual(TYPED);
  });
});

describe('when the send works', () => {
  it('shows the success message and, after "Enviar otro mensaje", an empty form', async () => {
    fetchMock.mockResolvedValueOnce(reply(500)).mockResolvedValueOnce(reply(200));
    typeEverything();
    await submit();
    await submit();

    expect(renderToStaticMarkup(render())).toContain('¡Mensaje enviado!');
    expect(notice()).toBeNull();

    const again = elements(render()).find((el) => el.type === 'button');
    (again?.props.onClick as () => void)();
    expect(values()).toEqual({ name: '', email: '', company: '', message: '' });
    expect(notice()).toBeNull();
  });
});
