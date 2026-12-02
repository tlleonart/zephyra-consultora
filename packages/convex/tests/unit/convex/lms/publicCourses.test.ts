/**
 * Lecturas públicas de cursos y archivo de un curso (convex/lms/courses.ts).
 *
 *  - Las tres lecturas públicas devuelven una lista fija de campos.
 *  - getAssetUrl resuelve un archivo por vez, para una alumna inscripta.
 *
 * Mismo patrón que el resto: `_handler` + ctx en memoria.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import * as courses from "../../../../convex/lms/courses";

type Row = Record<string, unknown> & { _id: string };
type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>;

const handlerOf = (name: string) =>
  ((courses as Record<string, unknown>)[name] as { _handler: Handler })
    ._handler;

const SECRET = process.env.SERVER_ACTION_SECRET as string;

const SCO_STRUCTURE = {
  organizations: { title: "Curso", items: [] },
  resources: [
    { identifier: "R1", href: "content/u1.html", files: ["content/u1.html"] },
  ],
};

/** Todos los campos que admite el esquema, más uno que no existe. */
const FULL_COURSE: Row = {
  _id: "course-1",
  _creationTime: 1,
  campusCourseId: "campus-1",
  title: "Curso",
  slug: "curso",
  description: "<p>Texto</p>",
  coverStorageId: "storage-cover",
  topic: "liderazgo",
  status: "published",
  scormStorageId: "storage-zip",
  scoFiles: {
    "content/u1.html": "storage-u1",
    "./js/app.js": "storage-js",
    "/css/a.css": "storage-css",
    "vacio.html": "",
  },
  manifest: "<manifest/>",
  scoStructure: SCO_STRUCTURE,
  entryPoint: "content/u1.html",
  priceUsd: 10,
  currency: "USD",
  isPurchasable: true,
  createdAt: 1,
  updatedAt: 2,
  archivedAt: 3,
  deletedBy: "admin-1",
  campoFuturo: "valor",
};

const PUBLIC_FIELDS = [
  "_id",
  "coverUrl",
  "description",
  "entryPoint",
  "isPurchasable",
  "priceUsd",
  "scoStructure",
  "slug",
  "title",
  "updatedAt",
];

const buildCtx = (tables: Record<string, Row[]>) => {
  const db = {
    get: vi.fn(
      async (id: string) =>
        Object.values(tables)
          .flat()
          .find((row) => row._id === id) ?? null
    ),
    query: vi.fn((table: string) => {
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
    }),
  };
  const storage = {
    getUrl: vi.fn(
      async (id: string): Promise<string | null> => `https://files.test/${id}`
    ),
  };
  return { ctx: { db, storage }, db, storage };
};

describe.each([
  ["listPublished", {}],
  ["listPublishedByTopic", { topic: "liderazgo" }],
  ["getBySlug", { slug: "curso" }],
])("%s", (name, args) => {
  const read = async (course: Row) => {
    const mocks = buildCtx({ lmsCourses: [course] });
    const result = await handlerOf(name)(mocks.ctx, args);
    return {
      ...mocks,
      course: (Array.isArray(result) ? result[0] : result) as Row,
    };
  };

  it("devuelve exactamente los campos públicos", async () => {
    const { course } = await read(FULL_COURSE);
    expect(Object.keys(course).sort()).toEqual(PUBLIC_FIELDS);
    expect(course).toEqual({
      _id: "course-1",
      title: "Curso",
      slug: "curso",
      description: "<p>Texto</p>",
      coverUrl: "https://files.test/storage-cover",
      scoStructure: SCO_STRUCTURE,
      entryPoint: "content/u1.html",
      priceUsd: 10,
      isPurchasable: true,
      updatedAt: 2,
    });
  });

  it("resuelve solo la portada", async () => {
    const { storage } = await read(FULL_COURSE);
    expect(storage.getUrl.mock.calls).toEqual([["storage-cover"]]);
  });

  it("sin portada devuelve coverUrl null y no consulta el storage", async () => {
    const { course, storage } = await read({
      ...FULL_COURSE,
      coverStorageId: undefined,
    });
    expect(course.coverUrl).toBeNull();
    expect(storage.getUrl).not.toHaveBeenCalled();
  });

  it.each([{ status: "draft" }, { status: "archived" }, { deletedAt: 1 }])(
    "no devuelve un curso con %j",
    async (change) => {
      const { course, storage } = await read({ ...FULL_COURSE, ...change });
      expect(course ?? null).toBeNull();
      expect(storage.getUrl).not.toHaveBeenCalled();
    }
  );
});

describe("getAssetUrl", () => {
  const LEARNER: Row = { _id: "learner-1", email: "alumna@zephyra.test" };
  const ENROLLMENT: Row = {
    _id: "enrollment-1",
    learnerId: "learner-1",
    courseId: "course-1",
    status: "active",
  };
  const ARGS = {
    serverSecret: SECRET,
    learnerId: "learner-1",
    slug: "curso",
    path: "content/u1.html",
  };

  const setup = (tables: Record<string, Row[]> = {}) => {
    const mocks = buildCtx({
      lmsCourses: [FULL_COURSE],
      lmsCustomers: [LEARNER],
      lmsEnrollments: [ENROLLMENT],
      ...tables,
    });
    const run = (args: Record<string, unknown> = {}) =>
      handlerOf("getAssetUrl")(mocks.ctx, { ...ARGS, ...args });
    return { ...mocks, run };
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("registra exactamente sus cuatro argumentos, obligatorios", () => {
    const { exportArgs } = (courses as Record<string, unknown>)
      .getAssetUrl as { exportArgs: () => string };
    expect(JSON.parse(exportArgs()).value).toEqual({
      serverSecret: { fieldType: { type: "string" }, optional: false },
      learnerId: {
        fieldType: { type: "id", tableName: "lmsCustomers" },
        optional: false,
      },
      slug: { fieldType: { type: "string" }, optional: false },
      path: { fieldType: { type: "string" }, optional: false },
    });
  });

  it.each([undefined, "", "otro"])(
    "con serverSecret = %j rechaza sin tocar la base ni el storage",
    async (serverSecret) => {
      const { run, db, storage } = setup();
      await expect(run({ serverSecret })).rejects.toThrow(/^no autorizado$/);
      expect(db.get).not.toHaveBeenCalled();
      expect(db.query).not.toHaveBeenCalled();
      expect(storage.getUrl).not.toHaveBeenCalled();
    }
  );

  it("sin la variable cargada rechaza", async () => {
    vi.stubEnv("SERVER_ACTION_SECRET", undefined);
    const { run, db } = setup();
    await expect(run()).rejects.toThrow(/^no autorizado$/);
    expect(db.query).not.toHaveBeenCalled();
  });

  it.each(["active", "completed"])(
    "con inscripción %s devuelve solo la URL del archivo",
    async (status) => {
      const { run, storage } = setup({
        lmsEnrollments: [{ ...ENROLLMENT, status }],
      });
      expect(await run()).toBe("https://files.test/storage-u1");
      expect(storage.getUrl.mock.calls).toEqual([["storage-u1"]]);
    }
  );

  it("una inscripción vencida no tapa a otra vigente del mismo curso", async () => {
    const { run } = setup({
      lmsEnrollments: [
        { ...ENROLLMENT, _id: "enrollment-0", status: "expired" },
        { ...ENROLLMENT, status: "completed" },
      ],
    });
    expect(await run()).toBe("https://files.test/storage-u1");
  });

  it.each<[string, Record<string, Row[]>]>([
    ["curso inexistente", { lmsCourses: [] }],
    ["curso en borrador", { lmsCourses: [{ ...FULL_COURSE, status: "draft" }] }],
    ["curso archivado", { lmsCourses: [{ ...FULL_COURSE, status: "archived" }] }],
    ["curso borrado", { lmsCourses: [{ ...FULL_COURSE, deletedAt: 1 }] }],
    ["curso sin archivos", { lmsCourses: [{ ...FULL_COURSE, scoFiles: undefined }] }],
    ["alumna inexistente", { lmsCustomers: [] }],
    ["alumna borrada", { lmsCustomers: [{ ...LEARNER, deletedAt: 1 }] }],
    ["sin inscripción", { lmsEnrollments: [] }],
    [
      "inscripción en otro curso",
      { lmsEnrollments: [{ ...ENROLLMENT, courseId: "course-2" }] },
    ],
    [
      "inscripción de otra alumna",
      { lmsEnrollments: [{ ...ENROLLMENT, learnerId: "learner-2" }] },
    ],
    [
      "inscripción vencida",
      { lmsEnrollments: [{ ...ENROLLMENT, status: "expired" }] },
    ],
  ])("%s: devuelve null sin consultar el storage", async (_case, tables) => {
    const { run, storage } = setup(tables);
    expect(await run()).toBeNull();
    expect(storage.getUrl).not.toHaveBeenCalled();
  });

  it.each([
    ["active", -1, true],
    ["active", 0, false],
    ["completed", 0, false],
    ["active", 1, false],
  ])(
    "inscripción %s con %s ms desde expiresAt: permite = %s",
    async (status, elapsed, allowed) => {
      vi.useFakeTimers({ now: 1_700_000_000_000 });
      const { run, storage } = setup({
        lmsEnrollments: [
          { ...ENROLLMENT, status, expiresAt: Date.now() - elapsed },
        ],
      });
      expect((await run()) !== null).toBe(allowed);
      expect(storage.getUrl).toHaveBeenCalledTimes(allowed ? 1 : 0);
    }
  );

  it.each([
    ["./content/u1.html", "storage-u1"],
    ["/content/u1.html", "storage-u1"],
    ["js/app.js", "storage-js"],
    ["./js/app.js", "storage-js"],
    ["css/a.css", "storage-css"],
  ])("la ruta %s resuelve %s", async (path, storageId) => {
    const { run } = setup();
    expect(await run({ path })).toBe(`https://files.test/${storageId}`);
  });

  it.each([
    "no-existe.html",
    "",
    "/",
    "vacio.html",
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "./constructor",
    "/__proto__",
    "../content/u1.html",
    "content/../content/u1.html",
    "../../otro-curso/content/u1.html",
  ])("la ruta %j devuelve null sin consultar el storage", async (path) => {
    const { run, storage } = setup();
    expect(await run({ path })).toBeNull();
    expect(storage.getUrl).not.toHaveBeenCalled();
  });

  it("si el archivo ya no está en el storage devuelve null", async () => {
    const { run, storage } = setup();
    storage.getUrl.mockResolvedValue(null);
    expect(await run()).toBeNull();
  });
});
