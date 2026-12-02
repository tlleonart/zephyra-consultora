/**
 * Logs a failed Convex call that sends private arguments. Convex error messages
 * can echo them, so only the error name and the Convex request id are logged.
 */
export const logConvexFailure = (action: string, error: unknown): void => {
  const name = error instanceof Error ? error.name : "unknown";
  const message = error instanceof Error ? error.message : "";
  const requestId = message.match(/\[Request ID: (\w+)\]/)?.[1] ?? "none";
  console.error(`${action} failed: ${name} (request id: ${requestId})`);
};
