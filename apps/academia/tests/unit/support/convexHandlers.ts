/**
 * Runs the real Convex handlers over rows in memory, so the app tests use the
 * same rules and return the same fields as the backend. Reads only.
 */
type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

/** `ctx` with the reads these tests need. Storage URLs carry the storage id. */
export const convexCtx = (tables: Tables) => ({
  db: {
    get: async (id: string) =>
      Object.values(tables)
        .flat()
        .find((row) => row._id === id) ?? null,
    query: (table: string) => {
      const conditions: Array<[string, unknown]> = [];
      const found = () =>
        (tables[table] ?? []).filter((row) =>
          conditions.every(([field, value]) => row[field] === value)
        );
      const builder = {
        field: (name: string) => name,
        eq: (field: string, value: unknown) => {
          conditions.push([field, value]);
          return builder;
        },
      };
      const stub = {
        withIndex: (_name: string, build: (q: typeof builder) => unknown) => {
          build(builder);
          return stub;
        },
        filter: (build: (q: typeof builder) => unknown) => {
          build(builder);
          return stub;
        },
        first: async () => found()[0] ?? null,
        collect: async () => found(),
      };
      return stub;
    },
  },
  storage: {
    getUrl: async (storageId: string) => `https://files.test/${storageId}`,
  },
});

type Handler = (ctx: unknown, args: Row) => Promise<unknown>;

export const runHandler = (
  registered: unknown,
  ctx: ReturnType<typeof convexCtx>,
  args: Row
) => (registered as { _handler: Handler })._handler(ctx, args);
