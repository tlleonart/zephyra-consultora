/**
 * Funciones que el panel llama solo desde sus server actions: cuentas
 * (convex/adminUsers.ts), precio de un curso y alta a un curso.
 *
 *  - Piden el secreto de servidor antes de usar la base.
 *  - Después, una cuenta activa con el rol guardado que corresponde.
 *  - Los errores que la pantalla explica llevan un código.
 *
 * Mismo patrón que trash.test.ts: `_handler` + ctx en memoria.
 */
import { describe, it, expect, vi } from "vitest";
import {
  create,
  getById,
  list,
  remove,
  update,
} from "../../../convex/adminUsers";
import { updateCoursePricing } from "../../../convex/lms/courses";
import { issueEnrollment } from "../../../convex/lms/enrollments";

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>;

const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

const SECRET = process.env.SERVER_ACTION_SECRET as string;
const HASH = "hash-guardado";

const SUPER = "adminUsers:super";
const ADMIN = "adminUsers:admin";
const INACTIVE = "adminUsers:inactive";
const REMOVED = "adminUsers:removed";
const MISSING = "adminUsers:missing";
const TARGET = "adminUsers:target";
const COURSE = "lmsCourses:1";
const LEARNER_EMAIL = "alumna@zephyra.test";

const account = (_id: string, role: string, extra = {}): Row => ({
  _id,
  name: `Nombre ${_id.split(":")[1]}`,
  email: `${_id.split(":")[1]}@zephyra.test`,
  passwordHash: HASH,
  role,
  isActive: true,
  createdAt: 1,
  ...extra,
});

const buildCtx = () => {
  const rows = new Map<string, Row>();
  const add = (row: Row) => rows.set(row._id, row);

  add(account(SUPER, "superadmin"));
  add(account(ADMIN, "admin"));
  add(account(INACTIVE, "superadmin", { isActive: false }));
  add(account(REMOVED, "superadmin", { deletedAt: 1, deletedBy: SUPER }));
  add(account(TARGET, "admin"));
  add({ _id: COURSE, title: "Curso", priceUsd: 10, isPurchasable: true });
  add({ _id: "lmsCourses:removed", title: "Curso", deletedAt: 1 });
  add({ _id: "lmsCustomers:1", email: LEARNER_EMAIL, type: "individual" });

  const db = {
    get: vi.fn(async (id: string) => rows.get(id) ?? null),
    query: vi.fn((table: string) => {
      const conditions: Array<[string, unknown]> = [];
      const found = () =>
        [...rows.values()].filter(
          (row) =>
            row._id.startsWith(`${table}:`) &&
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
    }),
    insert: vi.fn(async (table: string, row: Record<string, unknown>) => {
      const _id = `${table}:new`;
      rows.set(_id, { _id, ...row });
      return _id;
    }),
    patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      Object.assign(rows.get(id) ?? {}, patch);
    }),
  };

  return { ctx: { db }, db, rows };
};

type Db = ReturnType<typeof buildCtx>["db"];

const expectNoWrites = (db: Db) => {
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.patch).not.toHaveBeenCalled();
};

const expectUntouched = (db: Db) => {
  for (const method of Object.values(db)) {
    expect(method).not.toHaveBeenCalled();
  }
};

type Case = [string, unknown, Record<string, unknown>];

const NEW_ACCOUNT = {
  email: "nueva@zephyra.test",
  name: "Nueva",
  password: "clave-de-prueba",
  role: "superadmin",
};

const ACCOUNT_FUNCTIONS: Case[] = [
  ["adminUsers.list", list, {}],
  ["adminUsers.getById", getById, { targetId: TARGET }],
  ["adminUsers.create", create, NEW_ACCOUNT],
  ["adminUsers.update", update, { targetId: TARGET, password: "clave-de-prueba" }],
  ["adminUsers.remove", remove, { targetId: TARGET }],
];

const COURSE_FUNCTIONS: Case[] = [
  [
    "courses.updateCoursePricing",
    updateCoursePricing,
    { id: COURSE, priceUsd: 1, isPurchasable: true },
  ],
  [
    "enrollments.issueEnrollment",
    issueEnrollment,
    { courseId: COURSE, learnerEmail: LEARNER_EMAIL },
  ],
];

describe.each([...ACCOUNT_FUNCTIONS, ...COURSE_FUNCTIONS])(
  "%s: requisitos de acceso",
  (_name, fn, args) => {
    const handler = handlerOf(fn);

    it("registra serverSecret y userId como obligatorios", () => {
      const { exportArgs } = fn as { exportArgs: () => string };
      const fields = JSON.parse(exportArgs()).value;
      expect(fields.serverSecret).toEqual({
        fieldType: { type: "string" },
        optional: false,
      });
      expect(fields.userId).toEqual({
        fieldType: { type: "id", tableName: "adminUsers" },
        optional: false,
      });
    });

    it.each([
      ["sin secreto", {}],
      ["con un secreto incorrecto", { serverSecret: "otro" }],
      ["con un secreto vacío", { serverSecret: "" }],
    ])("rechaza %s sin tocar la base", async (_case, secretArgs) => {
      const { ctx, db } = buildCtx();
      await expect(
        handler(ctx, { ...args, userId: SUPER, ...secretArgs })
      ).rejects.toThrow(/^no autorizado$/);
      expectUntouched(db);
    });

    it.each([SECRET, ""])(
      "sin la variable cargada rechaza '%s' sin tocar la base",
      async (serverSecret) => {
        vi.stubEnv("SERVER_ACTION_SECRET", undefined);
        try {
          const { ctx, db } = buildCtx();
          await expect(
            handler(ctx, { ...args, userId: SUPER, serverSecret })
          ).rejects.toThrow(/^no autorizado$/);
          expectUntouched(db);
        } finally {
          vi.unstubAllEnvs();
        }
      }
    );

    it.each([
      ["inexistente", MISSING],
      ["inactiva", INACTIVE],
      ["borrada", REMOVED],
    ])("rechaza una cuenta %s y solo lee esa cuenta", async (_case, userId) => {
      const { ctx, db } = buildCtx();
      await expect(
        handler(ctx, { ...args, userId, serverSecret: SECRET })
      ).rejects.toThrow("Authentication required");
      expect([...new Set(db.get.mock.calls.flat())]).toEqual([userId]);
      expect(db.query).not.toHaveBeenCalled();
      expectNoWrites(db);
    });

    it("acepta a una superadmin", async () => {
      const { ctx } = buildCtx();
      await handler(ctx, { ...args, userId: SUPER, serverSecret: SECRET });
    });
  }
);

describe.each(ACCOUNT_FUNCTIONS)("%s: rol", (_name, fn, args) => {
  it("rechaza el rol admin y solo lee esa cuenta", async () => {
    const { ctx, db } = buildCtx();
    await expect(
      handlerOf(fn)(ctx, { ...args, userId: ADMIN, serverSecret: SECRET })
    ).rejects.toThrow("Super admin access required");
    expect(db.get.mock.calls).toEqual([[ADMIN]]);
    expect(db.query).not.toHaveBeenCalled();
    expectNoWrites(db);
  });
});

describe.each(COURSE_FUNCTIONS)("%s: rol", (_name, fn, args) => {
  it("acepta el rol admin", async () => {
    const { ctx } = buildCtx();
    await handlerOf(fn)(ctx, { ...args, userId: ADMIN, serverSecret: SECRET });
  });
});

describe("cuentas: resultado", () => {
  const credentials = { userId: SUPER, serverSecret: SECRET };

  it("list y getById no devuelven la contraseña ni cuentas borradas", async () => {
    const { ctx } = buildCtx();
    const users = (await handlerOf(list)(ctx, credentials)) as Row[];
    expect(users.map((u) => u._id)).toEqual([SUPER, ADMIN, INACTIVE, TARGET]);
    const user = await handlerOf(getById)(ctx, {
      ...credentials,
      targetId: TARGET,
    });
    expect(user).toMatchObject({ _id: TARGET });
    expect(JSON.stringify([users, user])).not.toContain(HASH);
    expect(
      await handlerOf(getById)(ctx, { ...credentials, targetId: REMOVED })
    ).toBeNull();
  });

  it("create guarda el mail normalizado y la contraseña con hash", async () => {
    const { ctx, rows } = buildCtx();
    const id = await handlerOf(create)(ctx, {
      ...credentials,
      ...NEW_ACCOUNT,
      email: "  Nueva@Zephyra.test ",
    });
    const row = rows.get(id as string)!;
    expect(row).toMatchObject({
      email: "nueva@zephyra.test",
      role: "superadmin",
      isActive: true,
    });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row).not.toHaveProperty("serverSecret");
  });

  it("remove registra a la cuenta que actúa", async () => {
    const { ctx, db } = buildCtx();
    await handlerOf(remove)(ctx, { ...credentials, targetId: TARGET });
    expect(db.patch.mock.calls).toEqual([
      [TARGET, { deletedAt: expect.any(Number), deletedBy: SUPER }],
    ]);
  });

  it.each<[string, unknown, Record<string, unknown>, string]>([
    [
      "create, mail repetido",
      create,
      { ...NEW_ACCOUNT, email: "ADMIN@zephyra.test" },
      "EMAIL_TAKEN",
    ],
    [
      "update, mail repetido",
      update,
      { targetId: TARGET, email: "admin@zephyra.test" },
      "EMAIL_TAKEN",
    ],
    [
      "update, cuenta borrada",
      update,
      { targetId: REMOVED, name: "X" },
      "USER_NOT_FOUND",
    ],
    [
      "remove, cuenta inexistente",
      remove,
      { targetId: MISSING },
      "USER_NOT_FOUND",
    ],
  ])("%s: responde con código y no escribe", async (_case, fn, args, code) => {
    const { ctx, db } = buildCtx();
    await expect(
      handlerOf(fn)(ctx, { ...credentials, ...args })
    ).rejects.toMatchObject({ name: "ConvexError", data: { code } });
    expectNoWrites(db);
  });

  const SHORT = "La contraseña debe tener al menos 8 caracteres";
  it.each<[string, unknown, Record<string, unknown>, string]>([
    ["create, contraseña corta", create, { ...NEW_ACCOUNT, password: "1234567" }, SHORT],
    ["update, contraseña corta", update, { targetId: TARGET, password: "1234567" }, SHORT],
    [
      "update, rol propio",
      update,
      { targetId: SUPER, role: "admin" },
      "No puedes cambiar tu propio rol",
    ],
    [
      "remove, cuenta propia",
      remove,
      { targetId: SUPER },
      "No puedes eliminarte a ti mismo",
    ],
  ])("%s: conserva la validación y no escribe", async (_case, fn, args, message) => {
    const { ctx, db } = buildCtx();
    await expect(
      handlerOf(fn)(ctx, { ...credentials, ...args })
    ).rejects.toThrow(message);
    expectNoWrites(db);
  });
});

describe("precio y alta: resultado", () => {
  const credentials = { userId: ADMIN, serverSecret: SECRET };

  it("updateCoursePricing guarda solo el precio y la venta", async () => {
    const { ctx, db } = buildCtx();
    await handlerOf(updateCoursePricing)(ctx, {
      ...credentials,
      id: COURSE,
      priceUsd: 25,
      isPurchasable: false,
    });
    expect(db.patch.mock.calls).toEqual([
      [
        COURSE,
        {
          priceUsd: 25,
          currency: "USD",
          isPurchasable: false,
          updatedAt: expect.any(Number),
        },
      ],
    ]);
  });

  it.each([
    [0, true, /mayor a 0/],
    [-1, false, /no puede ser negativo/],
  ])(
    "updateCoursePricing rechaza %s con venta %s",
    async (priceUsd, isPurchasable, message) => {
      const { ctx, db } = buildCtx();
      await expect(
        handlerOf(updateCoursePricing)(ctx, {
          ...credentials,
          id: COURSE,
          priceUsd,
          isPurchasable,
        })
      ).rejects.toThrow(message);
      expectNoWrites(db);
    }
  );

  it.each<[string, unknown, Record<string, unknown>, string]>([
    [
      "precio, curso borrado",
      updateCoursePricing,
      { id: "lmsCourses:removed", priceUsd: 1, isPurchasable: true },
      "COURSE_NOT_FOUND",
    ],
    [
      "alta, curso borrado",
      issueEnrollment,
      { courseId: "lmsCourses:removed", learnerEmail: LEARNER_EMAIL },
      "COURSE_NOT_FOUND",
    ],
    [
      "alta, alumna inexistente",
      issueEnrollment,
      { courseId: COURSE, learnerEmail: "otra@zephyra.test" },
      "LEARNER_NOT_FOUND",
    ],
  ])("%s: responde con código y no escribe", async (_case, fn, args, code) => {
    const { ctx, db } = buildCtx();
    await expect(
      handlerOf(fn)(ctx, { ...credentials, ...args })
    ).rejects.toMatchObject({ name: "ConvexError", data: { code } });
    expectNoWrites(db);
  });
});
