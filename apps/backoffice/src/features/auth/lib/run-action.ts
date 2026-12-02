import { ConvexError } from 'convex/values';
import { getSession, type SessionPayload } from './session';

// Server only: it reads the session cookie.

export type ActionFailure = { success: false; error: string };

export const actionFailure = (error: string): ActionFailure => ({
  success: false,
  error,
});

const SESSION_ERROR = 'Tu sesión venció. Vuelve a iniciar sesión';

const codeOf = (error: unknown): unknown =>
  error instanceof ConvexError ? error.data?.code : undefined;

// Convex error messages can echo the call arguments, so only the error name
// and the Convex request id are logged.
const logFailure = (action: string, error: unknown): void => {
  const name = error instanceof Error ? error.name : 'unknown';
  const message = error instanceof Error ? error.message : '';
  const requestId = message.match(/\[Request ID: (\w+)\]/)?.[1] ?? 'none';
  console.error(`${action} failed: ${name} (request id: ${requestId})`);
};

/**
 * Shared path of the panel's server actions. Without a valid session `run` is
 * not called. An error whose Convex code is listed in `messages` shows that
 * text; any other one shows `failure`, and its details stay out of the reply
 * and the log.
 */
export const runAction = async <T extends { success: true }>(
  action: string,
  failure: string,
  messages: ReadonlyMap<unknown, string>,
  run: (session: SessionPayload) => Promise<T | ActionFailure>
): Promise<T | ActionFailure> => {
  try {
    const session = await getSession();
    return session ? await run(session) : actionFailure(SESSION_ERROR);
  } catch (error) {
    const message = messages.get(codeOf(error));
    if (message) return actionFailure(message);
    logFailure(action, error);
    return actionFailure(failure);
  }
};

/** Arguments come from the browser. Convex checks the table of each id. */
export const isFilledString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/** The fields of a browser-sent object, to be read one by one. */
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
