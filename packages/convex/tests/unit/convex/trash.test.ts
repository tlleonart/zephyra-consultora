/**
 * Papelera (convex/trash.ts) y visibilidad de files.deleteFile.
 *
 *  - Las tres funciones piden el secreto de servidor y una cuenta activa antes
 *    de leer o escribir datos de la papelera.
 *  - restore y permanentDelete solo actúan sobre un elemento de la tabla
 *    indicada que esté en la papelera.
 *  - Las cuentas del panel las gestiona una superadmin.
 *
 * Mismo patrón que el resto: `_handler` + ctx en memoria. Los ids del ctx
 * tienen la forma `tabla:n`, y normalizeId reconoce la tabla por ese prefijo.
 */
import { describe, it, expect, vi } from "vitest";
import { list, permanentDelete, restore } from "../../../convex/trash";
import { deleteFile, generateUploadUrl, getUrl } from "../../../convex/files";

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>;

const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

const SECRET = process.env.SERVER_ACTION_SECRET as string;
const DELETED_AT = 1_700_000_000_000;

const SUPER = "adminUsers:super";
const ADMIN = "adminUsers:admin";
const INACTIVE = "adminUsers:inactive";
const REMOVED = "adminUsers:removed";
const MISSING = "adminUsers:missing";

const CONTENT_TYPES = [
  "blogPosts",
  "teamMembers",
  "projects",
  "services",
  "clients",
  "alliances",
] as const;
const ALL_TYPES = [...CONTENT_TYPES, "adminUsers"] as const;

const account = (_id: string, role: string, extra = {}): Row => ({
  _id,
  name: `Nombre ${_id.split(":")[1]}`,
  email: `${_id.split(":")[1]}@zephyra.test`,
  role,
  isActive: true,
  ...extra,
});

const buildCtx = () => {
  const rows = new Map<string, Row>();
  const add = (row: Row) => rows.set(row._id, row);

  add(account(SUPER, "superadmin"));
  add(account(ADMIN, "admin"));
  add(account(INACTIVE, "superadmin", { isActive: false }));
  add(account(REMOVED, "superadmin", { deletedAt: DELETED_AT, deletedBy: SUPER }));
  for (const table of CONTENT_TYPES) {
    const text = { title: `Titulo ${table}`, name: `Titulo ${table}` };
    add({ _id: `${table}:live`, ...text });
    add({ _id: `${table}:trashed`, ...text, deletedAt: DELETED_AT, deletedBy: SUPER });
  }
  add({ _id: "lmsCourses:1", title: "Curso", deletedAt: DELETED_AT });
  add({ _id: "projectAchievements:live", projectId: "projects:live" });
  add({ _id: "projectAchievements:trashed", projectId: "projects:trashed" });

  const tableOf = (id: string) => id.split(":")[0];

  const db = {
    normalizeId: vi.fn((table: string, id: string) =>
      id.includes(":") && tableOf(id) === table ? id : null
    ),
    get: vi.fn(async (id: string) => rows.get(id) ?? null),
    query: vi.fn((table: string) => {
      let keep: (row: Row) => boolean = () => true;
      const stub = {
        filter: () => {
          keep = (row) => row.deletedAt !== undefined;
          return stub;
        },
        withIndex: (
          _name: string,
          build: (q: { eq: (field: string, value: unknown) => void }) => void
        ) => {
          build({
            eq: (field, value) => {
              keep = (row) => row[field] === value;
            },
          });
          return stub;
        },
        collect: async () =>
          [...rows.values()].filter((r) => tableOf(r._id) === table && keep(r)),
      };
      return stub;
    }),
    patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      Object.assign(rows.get(id) ?? {}, patch);
    }),
    delete: vi.fn(async (id: string) => {
      rows.delete(id);
    }),
  };

  return { ctx: { db }, db, rows };
};

type Db = ReturnType<typeof buildCtx>["db"];

const expectNoWrites = (db: Db) => {
  expect(db.patch).not.toHaveBeenCalled();
  expect(db.delete).not.toHaveBeenCalled();
};

const expectUntouched = (db: Db) => {
  for (const method of Object.values(db)) {
    expect(method).not.toHaveBeenCalled();
  }
};

type Case = [string, Handler, Record<string, unknown>];

const FUNCTIONS: Case[] = [
  ["list", handlerOf(list), {}],
  ...ALL_TYPES.flatMap((entityType): Case[] => {
    const entityId = entityType === "adminUsers" ? REMOVED : `${entityType}:trashed`;
    const args = { entityType, entityId };
    return [
      [`restore ${entityType}`, handlerOf(restore), args],
      [`permanentDelete ${entityType}`, handlerOf(permanentDelete), args],
    ];
  }),
];

describe.each(FUNCTIONS)("trash.%s: requisitos de acceso", (_name, handler, args) => {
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
    ["ausente", undefined],
  ])("rechaza una cuenta %s y solo lee esa cuenta", async (_case, userId) => {
    const { ctx, db } = buildCtx();
    await expect(
      handler(ctx, { ...args, userId, serverSecret: SECRET })
    ).rejects.toThrow("Authentication required");
    expect(db.get.mock.calls).toEqual(userId ? [[userId]] : []);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.normalizeId).not.toHaveBeenCalled();
    expectNoWrites(db);
  });
});

describe("trash: argumentos registrados", () => {
  it.each([
    ["list", list],
    ["restore", restore],
    ["permanentDelete", permanentDelete],
  ])("%s exige serverSecret y userId", (_name, fn) => {
    const { exportArgs } = fn as unknown as { exportArgs: () => string };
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
});

describe("trash.list", () => {
  it.each([SUPER, ADMIN])("lista todas las entidades para %s", async (userId) => {
    const { ctx, db } = buildCtx();
    const items = (await handlerOf(list)(ctx, {
      userId,
      serverSecret: SECRET,
    })) as Array<Record<string, unknown>>;

    expect(items.map((i) => i.entityType).sort()).toEqual([...ALL_TYPES].sort());
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(
        ["_id", "deletedAt", "deletedByName", "entityType", "name"].sort()
      );
      expect(item.deletedByName).toBe("Nombre super");
    }
    expect(JSON.stringify(items)).not.toContain(SUPER);
    expectNoWrites(db);
  });
});

describe("trash.restore", () => {
  const run = handlerOf(restore);

  it.each(CONTENT_TYPES)("una cuenta admin restaura %s", async (entityType) => {
    const { ctx, db } = buildCtx();
    const entityId = `${entityType}:trashed`;
    await run(ctx, { entityType, entityId, userId: ADMIN, serverSecret: SECRET });
    expect(db.patch.mock.calls).toEqual([
      [entityId, { deletedAt: undefined, deletedBy: undefined }],
    ]);
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("una superadmin restaura una cuenta del panel", async () => {
    const { ctx, db } = buildCtx();
    await run(ctx, {
      entityType: "adminUsers",
      entityId: REMOVED,
      userId: SUPER,
      serverSecret: SECRET,
    });
    expect(db.patch.mock.calls).toEqual([
      [REMOVED, { deletedAt: undefined, deletedBy: undefined }],
    ]);
  });
});

describe("trash.permanentDelete", () => {
  const run = handlerOf(permanentDelete);

  it.each(CONTENT_TYPES)("una cuenta admin elimina %s", async (entityType) => {
    const { ctx, db } = buildCtx();
    const entityId = `${entityType}:trashed`;
    await run(ctx, { entityType, entityId, userId: ADMIN, serverSecret: SECRET });
    expect(db.delete.mock.calls).toEqual(
      entityType === "projects"
        ? [["projectAchievements:trashed"], [entityId]]
        : [[entityId]]
    );
    expect(db.patch).not.toHaveBeenCalled();
  });

  it("una superadmin elimina una cuenta del panel", async () => {
    const { ctx, db } = buildCtx();
    await run(ctx, {
      entityType: "adminUsers",
      entityId: REMOVED,
      userId: SUPER,
      serverSecret: SECRET,
    });
    expect(db.delete.mock.calls).toEqual([[REMOVED]]);
  });

  it("una cuenta no se elimina a sí misma", async () => {
    const { ctx, db } = buildCtx();
    await expect(
      run(ctx, {
        entityType: "adminUsers",
        entityId: SUPER,
        userId: SUPER,
        serverSecret: SECRET,
      })
    ).rejects.toThrow("No puedes eliminarte a ti mismo");
    expectNoWrites(db);
  });
});

describe.each([
  ["restore", handlerOf(restore)],
  ["permanentDelete", handlerOf(permanentDelete)],
])("trash.%s: rol y elemento", (_name, run) => {
  it("pide superadmin para las cuentas del panel, antes de leer el elemento", async () => {
    const { ctx, db } = buildCtx();
    await expect(
      run(ctx, {
        entityType: "adminUsers",
        entityId: REMOVED,
        userId: ADMIN,
        serverSecret: SECRET,
      })
    ).rejects.toThrow("Super admin access required");
    expect(db.get.mock.calls).toEqual([[ADMIN]]);
    expectNoWrites(db);
  });

  it.each(
    ALL_TYPES.flatMap((entityType) => [
      [entityType, "un curso", "lmsCourses:1"],
      [
        entityType,
        "un elemento de otra tabla de la papelera",
        entityType === "services" ? "clients:trashed" : "services:trashed",
      ],
      [entityType, "un id sin formato", "cualquiera"],
      [entityType, "un elemento inexistente", `${entityType}:missing`],
      [
        entityType,
        "un elemento que no está en la papelera",
        entityType === "adminUsers" ? ADMIN : `${entityType}:live`,
      ],
    ])
  )("%s: rechaza %s (%s) sin escribir", async (entityType, _case, entityId) => {
    const { ctx, db } = buildCtx();
    await expect(
      run(ctx, { entityType, entityId, userId: SUPER, serverSecret: SECRET })
    ).rejects.toThrow("El elemento no está en la papelera");
    expect(db.normalizeId).toHaveBeenCalledWith(entityType, entityId);
    expect(db.query).not.toHaveBeenCalled();
    expectNoWrites(db);
  });
});

describe("files: visibilidad de las funciones", () => {
  const marks = (fn: unknown) => {
    const { isMutation, isInternal, isPublic } = fn as {
      isMutation?: boolean;
      isInternal?: boolean;
      isPublic?: boolean;
    };
    return { isMutation, isInternal, isPublic };
  };

  it("deleteFile es una mutation interna", () => {
    expect(marks(deleteFile)).toEqual({
      isMutation: true,
      isInternal: true,
      isPublic: undefined,
    });
  });

  it("generateUploadUrl y getUrl siguen disponibles para las apps", () => {
    expect(marks(generateUploadUrl).isPublic).toBe(true);
    expect(marks(getUrl).isPublic).toBe(true);
  });
});
