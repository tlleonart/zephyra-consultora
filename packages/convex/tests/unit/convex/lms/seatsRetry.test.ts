/**
 * claimSeat (convex/lms/seats.ts): reintento de un canje ya hecho.
 *
 * El reintento presenta la misma invitación, dentro del plazo, y devuelve el
 * canje existente sin escribir. En cualquier otro caso la respuesta es una
 * sola. El primer canje se prueba en seats.test.ts.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { claimSeat, releaseSeat } from "../../../../convex/lms/seats";
import { hashOpaqueToken } from "../../../../convex/model/passwords";

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>;

const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const claim = handlerOf(claimSeat);

const NOW = 1_700_000_000_000;
const TEN_MINUTES = 10 * 60 * 1000;
const TOKEN = "a".repeat(64);
const OTHER_TOKEN = "b".repeat(64);

const ARGS = {
  token: TOKEN,
  claimRequestId: "claim-1",
  organizationId: "org-1",
  seatPackId: "pack-1",
  employeeEmail: "alumna@acme.test",
};

const pack = (_id: string, organizationId: string): Row => ({
  _id,
  organizationId,
  courseId: "course-1",
  totalSeats: 2,
  availableSeats: 1,
  claimedSeats: 1,
});

/** Un canje hecho en NOW: asiento, inscripción e invitación usada. */
const seed = async () => {
  const invite = {
    purpose: "seat_invite",
    seatPackId: "pack-1",
    expiresAt: NOW + 1000,
    usedAt: NOW,
  };
  const learner = { type: "org_learner", organizationId: "org-1" };
  const tables = {
    lmsOrganizations: [
      { _id: "org-1", name: "Acme", ownerCustomerId: "owner-1" },
      { _id: "org-2", name: "Otra", ownerCustomerId: "owner-2" },
    ] as Row[],
    lmsSeatPacks: [
      pack("pack-1", "org-1"),
      pack("pack-2", "org-1"),
      pack("pack-3", "org-2"),
    ],
    lmsCustomers: [
      {
        _id: "owner-1",
        email: "duena@acme.test",
        type: "org_admin",
        activatedAt: 1,
        organizationId: "org-1",
      },
      { _id: "learner-1", email: "alumna@acme.test", ...learner },
      { _id: "learner-2", email: "otra@acme.test", ...learner },
    ] as Row[],
    lmsSeats: [
      {
        _id: "seat-1",
        seatPackId: "pack-1",
        status: "claimed",
        claimedBy: "learner-1",
        claimedAt: NOW,
        claimRequestId: "claim-1",
      },
      { _id: "seat-2", seatPackId: "pack-1", status: "available" },
    ] as Row[],
    lmsEnrollments: [
      {
        _id: "enrollment-1",
        seatId: "seat-1",
        learnerId: "learner-1",
        courseId: "course-1",
        status: "active",
        claimRequestId: "claim-1",
        progressPercent: 0,
      },
    ] as Row[],
    lmsMagicLinkTokens: [
      {
        _id: "token-1",
        email: "alumna@acme.test",
        tokenHash: await hashOpaqueToken(TOKEN),
        ...invite,
      },
      {
        _id: "token-2",
        email: "otra@acme.test",
        tokenHash: await hashOpaqueToken(OTHER_TOKEN),
        ...invite,
      },
    ] as Row[],
  };
  return tables;
};

type Tables = Awaited<ReturnType<typeof seed>>;
type TableName = keyof Tables;

const buildCtx = (tables: Tables) => {
  const rows = () => Object.values(tables).flat();
  const db = {
    get: vi.fn(async (id: string) => rows().find((r) => r._id === id) ?? null),
    query: vi.fn((table: TableName) => {
      const conditions: Array<[string, unknown]> = [];
      const found = () =>
        tables[table].filter((row) =>
          conditions.every(([field, value]) => row[field] === value)
        );
      const builder = {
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
        first: async () => found()[0] ?? null,
        collect: async () => found(),
      };
      return stub;
    }),
    insert: vi.fn(async (table: TableName, row: Record<string, unknown>) => {
      const _id = `${table}-new`;
      tables[table].push({ _id, ...row });
      return _id;
    }),
    patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      Object.assign(rows().find((r) => r._id === id) ?? {}, patch);
    }),
  };
  return { db };
};

/** Ni escrituras ni cambios: incluye los contadores del pack. */
const expectUnchanged = (
  tables: Tables,
  before: string,
  { db }: ReturnType<typeof buildCtx>
) => {
  expect(JSON.stringify(tables)).toBe(before);
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.patch).not.toHaveBeenCalled();
};

const REJECTION = {
  name: "ConvexError",
  data: { code: "CLAIM_RETRY_REJECTED" },
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("claimSeat: reintento válido", () => {
  it.each([
    ["enseguida", 0, {}],
    ["a los 10 minutos exactos", TEN_MINUTES, {}],
    [
      "con mayúsculas y espacios en el mail",
      1000,
      { employeeEmail: "  Alumna@ACME.test " },
    ],
  ])("%s devuelve el mismo canje y no escribe", async (_case, elapsed, args) => {
    const tables = await seed();
    const before = JSON.stringify(tables);
    const ctx = buildCtx(tables);
    vi.setSystemTime(NOW + elapsed);

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await claim(ctx, { ...ARGS, ...args })).toEqual({
        seatId: "seat-1",
        enrollmentId: "enrollment-1",
        learnerId: "learner-1",
        alreadyClaimed: true,
      });
    }
    expectUnchanged(tables, before, ctx);
  });

  it("vale también con el curso terminado", async () => {
    const tables = await seed();
    tables.lmsEnrollments[0].status = "completed";
    expect(await claim(buildCtx(tables), ARGS)).toMatchObject({
      learnerId: "learner-1",
      alreadyClaimed: true,
    });
  });
});

describe("claimSeat: reintento rechazado", () => {
  const change =
    (table: TableName, index: number, patch: Record<string, unknown>) =>
    (tables: Tables) => {
      Object.assign(tables[table][index], patch);
    };
  const none = () => {};

  it.each<[string, Record<string, unknown>, (tables: Tables) => void]>([
    ["invitación inexistente", { token: "c".repeat(64) }, none],
    ["invitación vacía", { token: "" }, none],
    [
      "link de otro tipo",
      {},
      change("lmsMagicLinkTokens", 0, { purpose: "learner_signin" }),
    ],
    [
      "invitación de otro pack",
      {},
      change("lmsMagicLinkTokens", 0, { seatPackId: "pack-2" }),
    ],
    [
      "invitación sin pack",
      {},
      change("lmsMagicLinkTokens", 0, { seatPackId: undefined }),
    ],
    ["pack distinto en el pedido", { seatPackId: "pack-2" }, none],
    [
      "invitación y pedido de otro pack",
      { seatPackId: "pack-2" },
      change("lmsMagicLinkTokens", 0, { seatPackId: "pack-2" }),
    ],
    ["pack inexistente", { seatPackId: "pack-9" }, none],
    ["organización distinta en el pedido", { organizationId: "org-2" }, none],
    [
      "pack y organización de otra empresa",
      { organizationId: "org-2", seatPackId: "pack-3" },
      none,
    ],
    ["otro mail en el pedido", { employeeEmail: "otra@acme.test" }, none],
    ["mail vacío", { employeeEmail: " " }, none],
    [
      "invitación y mail de otra persona",
      { token: OTHER_TOKEN, employeeEmail: "otra@acme.test" },
      none,
    ],
    [
      "invitación de otra persona con el mail de la inscripta",
      { token: OTHER_TOKEN },
      none,
    ],
    [
      "invitación sin usar",
      {},
      change("lmsMagicLinkTokens", 0, { usedAt: undefined }),
    ],
    [
      "invitación usada hace 10 minutos y 1 ms",
      {},
      change("lmsMagicLinkTokens", 0, { usedAt: NOW - TEN_MINUTES - 1 }),
    ],
    [
      "asiento sin inscripción",
      {},
      (tables) => {
        tables.lmsEnrollments.length = 0;
      },
    ],
    [
      "alumna inexistente",
      {},
      (tables) => {
        tables.lmsCustomers.splice(1, 1);
      },
    ],
    ["alumna borrada", {}, change("lmsCustomers", 1, { deletedAt: 1 })],
    [
      "asiento de otra alumna",
      {},
      change("lmsSeats", 0, { claimedBy: "learner-2" }),
    ],
    ["asiento no asignado", {}, change("lmsSeats", 0, { status: "released" })],
    [
      "asiento e inscripción de otra alumna",
      {},
      (tables) => {
        tables.lmsSeats[0].claimedBy = "learner-2";
        tables.lmsEnrollments[0].learnerId = "learner-2";
      },
    ],
  ])("%s: la misma respuesta, sin escribir", async (_case, args, prepare) => {
    const tables = await seed();
    prepare(tables);
    const before = JSON.stringify(tables);
    const ctx = buildCtx(tables);

    const error = await claim(ctx, { ...ARGS, ...args }).then(
      () => null,
      (e: Error & { data: unknown }) => e
    );
    expect(error).toMatchObject(REJECTION);
    expect(error?.data).toEqual(REJECTION.data);
    expect(error?.message).toBe('{"code":"CLAIM_RETRY_REJECTED"}');
    expectUnchanged(tables, before, ctx);
  });

  it("un asiento liberado y reasignado no responde al canje anterior", async () => {
    const tables = await seed();
    const ctx = buildCtx(tables);
    await handlerOf(releaseSeat)(ctx, {
      callerCustomerId: "owner-1",
      organizationId: "org-1",
      seatId: "seat-1",
    });

    const expectUsedInvite = async () => {
      const before = JSON.stringify(tables);
      await expect(claim(ctx, ARGS)).rejects.toThrow(/ya fue usada/);
      expect(JSON.stringify(tables)).toBe(before);
    };
    await expectUsedInvite();

    Object.assign(tables.lmsSeats[0], {
      status: "claimed",
      claimedBy: "learner-2",
      claimRequestId: "claim-2",
    });
    tables.lmsEnrollments.push({
      _id: "enrollment-2",
      seatId: "seat-1",
      learnerId: "learner-2",
      courseId: "course-1",
      status: "active",
    });
    await expectUsedInvite();

    const before = JSON.stringify(tables);
    await expect(
      claim(ctx, { ...ARGS, claimRequestId: "claim-2" })
    ).rejects.toMatchObject(REJECTION);
    expect(JSON.stringify(tables)).toBe(before);
  });
});
