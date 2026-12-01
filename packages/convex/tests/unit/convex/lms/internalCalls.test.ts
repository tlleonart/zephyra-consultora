/**
 * Llamadas entre funciones de Convex: compra individual, mail de confirmación
 * desde la tarea agendada y carga de un curso.
 *
 * En runtime `api` e `internal` son el mismo objeto, y `getFunctionName` da lo
 * mismo con cualquiera de los dos. Por eso acá se reemplazan por dos árboles
 * que además recuerdan de cuál salió cada referencia. El ctx de prueba ejecuta
 * los handlers reales sobre una base en memoria y, como los tipos de Convex,
 * rechaza una referencia de `api` a una función interna (y al revés).
 *
 * MercadoPago (fetch) y el envío de mails (nodemailer) están simulados.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";

const { sendMailMock } = vi.hoisted(() => ({
  sendMailMock: vi.fn<
    (mail: Record<string, unknown>) => Promise<{ messageId: string }>
  >(async () => ({ messageId: "mock" })),
}));
vi.mock("nodemailer", () => ({
  createTransport: () => ({ sendMail: sendMailMock }),
}));

vi.mock("../../../../convex/_generated/api", () => {
  const functionName = Symbol.for("functionName");
  const tree = (root: "api" | "internal", parts: string[]): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "root") return root;
          if (prop === functionName) {
            return `${parts.slice(0, -1).join("/")}:${parts.at(-1)}`;
          }
          if (typeof prop !== "string") return undefined;
          return tree(root, [...parts, prop]);
        },
      }
    );
  return { api: tree("api", []), internal: tree("internal", []) };
});

import { getCurrentUser } from "../../../../convex/adminUsers";
import { getLearnerById } from "../../../../convex/lms/auth";
import {
  getCourseForCheckout,
  ingestScormPackage,
  insertCourse,
} from "../../../../convex/lms/courses";
import {
  getMyEnrollment,
  grantEnrollmentForOrder,
} from "../../../../convex/lms/enrollments";
import { createCheckout } from "../../../../convex/lms/payment/checkout";
import { sendBuyerConfirmationEmail } from "../../../../convex/lms/payment/email";
import { processVerifiedPayment } from "../../../../convex/lms/payment/internal";
import { recordRevenueShare } from "../../../../convex/lms/payment/ledger";
import {
  createOrder,
  getPendingOrder,
  updateOrderWithMpPreference,
} from "../../../../convex/lms/payment/orders";

const { internal: realInternal } = await vi.importActual<
  typeof import("../../../../convex/_generated/api")
>("../../../../convex/_generated/api");

const GET_LEARNER = getFunctionName(realInternal.lms.auth.getLearnerById);
const GET_USER = getFunctionName(realInternal.adminUsers.getCurrentUser);
const SEND_EMAIL = getFunctionName(
  realInternal.lms.payment.email.sendBuyerConfirmationEmail
);

interface Registered {
  isInternal?: boolean;
  isPublic?: boolean;
  _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
}

const FUNCTIONS = Object.fromEntries(
  Object.entries({
    "adminUsers:getCurrentUser": getCurrentUser,
    "lms/auth:getLearnerById": getLearnerById,
    "lms/courses:getCourseForCheckout": getCourseForCheckout,
    "lms/courses:ingestScormPackage": ingestScormPackage,
    "lms/courses:insertCourse": insertCourse,
    "lms/enrollments:getMyEnrollment": getMyEnrollment,
    "lms/enrollments:grantEnrollmentForOrder": grantEnrollmentForOrder,
    "lms/payment/checkout:createCheckout": createCheckout,
    "lms/payment/email:sendBuyerConfirmationEmail": sendBuyerConfirmationEmail,
    "lms/payment/internal:processVerifiedPayment": processVerifiedPayment,
    "lms/payment/ledger:recordRevenueShare": recordRevenueShare,
    "lms/payment/orders:createOrder": createOrder,
    "lms/payment/orders:getPendingOrder": getPendingOrder,
    "lms/payment/orders:updateOrderWithMpPreference":
      updateOrderWithMpPreference,
  }).map(([name, fn]) => [name, fn as unknown as Registered])
);

interface Row {
  _id: string;
  [field: string]: unknown;
}

type Ref = { root: "api" | "internal" };

/** Base en memoria + ctx que despacha cada referencia a su handler real. */
function makeBackend(tables: Record<string, Row[]>, files: Record<string, string> = {}) {
  const rows = () => Object.values(tables).flat();
  const calls: string[] = [];
  const scheduled: Array<{ delay: number; ref: Ref; args: unknown }> = [];

  const db = {
    get: async (id: string) => rows().find((row) => row._id === id) ?? null,
    insert: async (table: string, row: Record<string, unknown>) => {
      const list = (tables[table] ??= []);
      const _id = `${table}:${list.length + 1}`;
      list.push({ _id, ...row });
      return _id;
    },
    patch: async (id: string, patch: Record<string, unknown>) => {
      Object.assign(rows().find((row) => row._id === id)!, patch);
    },
    query: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const matches = () =>
        (tables[table] ?? []).filter((row) =>
          filters.every(([field, value]) => row[field] === value)
        );
      const index = {
        eq(field: string, value: unknown) {
          filters.push([field, value]);
          return index;
        },
      };
      const chain = {
        withIndex(_name: string, build: (q: typeof index) => unknown) {
          build(index);
          return chain;
        },
        first: async () => matches()[0] ?? null,
        collect: async () => matches(),
      };
      return chain;
    },
  };

  const run = async (ref: Ref, args: unknown): Promise<unknown> => {
    const name = getFunctionName(ref as never);
    const fn = FUNCTIONS[name];
    if (!fn) throw new Error(`función no prevista en el test: ${name}`);
    calls.push(`${ref.root} ${name}`);
    const visible = ref.root === "api" ? fn.isPublic : fn.isInternal;
    if (!visible) throw new Error(`${ref.root} no alcanza a ${name}`);
    return fn._handler(ctx, args);
  };

  const ctx = {
    db,
    runQuery: run,
    runMutation: run,
    storage: {
      get: async (id: string) =>
        id in files ? { text: async () => files[id] } : null,
    },
    scheduler: {
      runAfter: async (delay: number, ref: Ref, args: unknown) => {
        scheduled.push({ delay, ref, args });
      },
    },
  };

  return { ctx, run, calls, scheduled, tables };
}

const LEARNER: Row = {
  _id: "lmsCustomers:buyer",
  email: "buyer@example.com",
  type: "individual",
  passwordHash: "hash",
};
const COURSE: Row = {
  _id: "lmsCourses:course",
  title: "Curso X",
  slug: "curso-x",
  status: "published",
  isPurchasable: true,
  priceUsd: 90,
};
const CHECKOUT_ARGS = { learnerId: LEARNER._id, courseId: COURSE._id };

beforeEach(() => {
  sendMailMock.mockClear();
  vi.stubEnv("MP_ACCESS_TOKEN", "test-access-token");
  vi.stubEnv("MP_WEBHOOK_SECRET", "test-webhook-secret");
  vi.stubEnv("MP_PUBLIC_KEY", "test-public-key");
  vi.stubEnv("CONVEX_SITE_URL", "https://test.convex.site");
  vi.stubEnv("ZEPHYRA_ACADEMIA_URL", "https://academia.test");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("EMAIL_USER", "no-reply@example.com");
  vi.stubEnv("EMAIL_PASSWORD", "test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("el control distingue api de internal", () => {
  it("el nombre es el mismo, el origen no", async () => {
    const { api, internal } = await import(
      "../../../../convex/_generated/api"
    );
    const viaApi = (api as unknown as typeof internal).lms.auth.getLearnerById;
    const viaInternal = internal.lms.auth.getLearnerById;

    expect(getFunctionName(viaApi)).toBe(GET_LEARNER);
    expect(getFunctionName(viaInternal)).toBe(GET_LEARNER);
    expect((viaApi as unknown as Ref).root).toBe("api");
    expect((viaInternal as unknown as Ref).root).toBe("internal");
  });
});

describe("compra individual", () => {
  function stubMercadoPago() {
    const fetchMock = vi.fn<
      (url: string, init: { body: string }) => Promise<unknown>
    >(async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ id: "pref-1", init_point: "https://mp.test/go" }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("crea la orden y la preferencia con los mismos datos", async () => {
    const fetchMock = stubMercadoPago();
    const { ctx, calls, tables } = makeBackend({
      lmsCustomers: [{ ...LEARNER }],
      lmsCourses: [{ ...COURSE }],
    });

    const result = await FUNCTIONS[
      "lms/payment/checkout:createCheckout"
    ]._handler(ctx, CHECKOUT_ARGS);

    expect(result).toEqual({ redirectUrl: "https://mp.test/go" });
    expect(calls).toEqual([
      `internal ${GET_LEARNER}`,
      "api lms/enrollments:getMyEnrollment",
      "internal lms/courses:getCourseForCheckout",
      "internal lms/payment/orders:getPendingOrder",
      "internal lms/payment/orders:createOrder",
      "internal lms/payment/orders:updateOrderWithMpPreference",
    ]);
    expect(tables.lmsOrders).toEqual([
      expect.objectContaining({
        _id: "lmsOrders:1",
        customerId: LEARNER._id,
        courseId: COURSE._id,
        priceUsd: 90,
        status: "pending_payment",
        externalReference: "lmsOrders:1",
        mpPreferenceId: "pref-1",
      }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      items: [
        {
          id: COURSE._id,
          title: "Curso X",
          quantity: 1,
          currency_id: "USD",
          unit_price: 90,
        },
      ],
      payer: { email: "buyer@example.com" },
      external_reference: "lmsOrders:1",
    });
  });

  it.each([
    ["no existe", []],
    ["fue dada de baja", [{ ...LEARNER, deletedAt: 1 }]],
  ])("si la alumna %s, no crea la orden ni llama a MercadoPago", async (_case, learners) => {
    const fetchMock = stubMercadoPago();
    const { ctx, calls, tables } = makeBackend({
      lmsCustomers: learners,
      lmsCourses: [{ ...COURSE }],
    });

    await expect(
      FUNCTIONS["lms/payment/checkout:createCheckout"]._handler(
        ctx,
        CHECKOUT_ARGS
      )
    ).rejects.toThrow("Learner no encontrado");

    expect(calls).toEqual([`internal ${GET_LEARNER}`]);
    expect(tables.lmsOrders).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("mail de confirmación desde la tarea agendada", () => {
  it("el pago aprobado agenda el mail y la tarea lo envía a la compradora", async () => {
    const { ctx, run, calls, scheduled, tables } = makeBackend({
      lmsCustomers: [{ ...LEARNER }],
      lmsCourses: [{ ...COURSE }],
      lmsOrders: [
        {
          _id: "lmsOrders:seed",
          customerId: LEARNER._id,
          courseId: COURSE._id,
          priceUsd: 90,
          status: "pending_payment",
          externalReference: "lmsOrders:seed",
        },
      ],
    });

    const outcome = await FUNCTIONS[
      "lms/payment/internal:processVerifiedPayment"
    ]._handler(ctx, {
      fetched: {
        id: "mp-1",
        status: "approved",
        amount: 16200,
        currency: "ARS",
        external_reference: "lmsOrders:seed",
        feeDetails: [],
      },
      priorEvents: [],
    });

    expect(outcome).toMatchObject({ outcome: "approved" });
    expect(tables.lmsOrders[0].status).toBe("paid");
    expect(tables.lmsEnrollments).toHaveLength(1);
    expect(sendMailMock).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].delay).toBe(0);
    expect(scheduled[0].ref.root).toBe("internal");
    expect(getFunctionName(scheduled[0].ref as never)).toBe(SEND_EMAIL);

    calls.length = 0;
    await run(scheduled[0].ref, scheduled[0].args);

    expect(calls).toEqual([
      `internal ${SEND_EMAIL}`,
      `internal ${GET_LEARNER}`,
    ]);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock.mock.calls[0][0]).toMatchObject({
      to: "buyer@example.com",
      subject: "Compra confirmada: Curso X",
      text: expect.stringContaining(
        "https://academia.test/cursos/curso-x/player"
      ),
    });
  });
});

describe("carga de un curso", () => {
  const MANIFEST = `<?xml version="1.0"?>
<manifest identifier="TEST-MANIFEST">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations>
    <organization identifier="ORG">
      <title>Curso de prueba</title>
      <item identifier="I1" identifierref="R1"><title>Unidad 1</title></item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" adlcp:scormtype="sco" href="index.html"/>
  </resources>
</manifest>`;
  const ARGS = {
    userId: "adminUsers:admin",
    campusCourseId: "CAMPUS-1",
    files: [
      { path: "imsmanifest.xml", storageId: "storage:manifest" },
      { path: "index.html", storageId: "storage:index" },
    ],
  };
  const ADMIN: Row = {
    _id: "adminUsers:admin",
    role: "admin",
    isActive: true,
    passwordHash: "hash",
  };

  it("consulta la cuenta y crea el curso en borrador", async () => {
    const { ctx, calls, tables } = makeBackend(
      { adminUsers: [{ ...ADMIN }] },
      { "storage:manifest": MANIFEST }
    );

    const result = await FUNCTIONS["lms/courses:ingestScormPackage"]._handler(
      ctx,
      ARGS
    );

    expect(calls).toEqual([
      `internal ${GET_USER}`,
      "internal lms/courses:insertCourse",
    ]);
    expect(result).toMatchObject({
      courseId: "lmsCourses:1",
      slug: "curso-de-prueba",
      title: "Curso de prueba",
      entryPoint: "index.html",
      fileCount: 2,
      archivedPriorCount: 0,
    });
    expect(tables.lmsCourses).toEqual([
      expect.objectContaining({
        campusCourseId: "CAMPUS-1",
        status: "draft",
        scoFiles: {
          "imsmanifest.xml": "storage:manifest",
          "index.html": "storage:index",
        },
      }),
    ]);
  });

  it.each([
    ["inactiva", { isActive: false }, "Authentication required"],
    ["dada de baja", { deletedAt: 1 }, "Authentication required"],
    ["sin el rol", { role: "viewer" }, "Admin access required"],
  ])("rechaza a una cuenta %s sin crear el curso", async (_case, change, message) => {
    const { ctx, calls, tables } = makeBackend(
      { adminUsers: [{ ...ADMIN, ...change }] },
      { "storage:manifest": MANIFEST }
    );

    await expect(
      FUNCTIONS["lms/courses:ingestScormPackage"]._handler(ctx, ARGS)
    ).rejects.toThrow(message);

    expect(calls).toEqual([`internal ${GET_USER}`]);
    expect(tables.lmsCourses).toBeUndefined();
  });
});
