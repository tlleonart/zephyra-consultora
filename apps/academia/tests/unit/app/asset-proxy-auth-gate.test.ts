/**
 * ASSET PROXY ACCESS GATE (T-fe-008b) — the security control, pinned.
 *
 * This route streams PAID course content. Before T-fe-008b it authenticated
 * nothing: an anonymous `GET /api/lms/asset/<publicSlug>/imsmanifest.xml`
 * returned the real manifest (which enumerates every file in the package) and
 * `content/unidad_01/unidad.html` returned 73 KB of real course material. The
 * slug is public — it is in the catalog HTML — so that was the entire revenue
 * model behind a guessable URL.
 *
 * These tests exist so the control cannot be deleted or weakened silently. If
 * someone removes the session read or the enrollment check, the corresponding
 * case here goes red. Making them green by relaxing the expectations is a
 * sprint-level regression, not a fix.
 *
 * The `completed` case is not padding: the obvious implementation would gate on
 * `enrollments.getMyEnrollment`, which hard-filters `status: "active"` and would
 * therefore lock out every learner who already finished the course. That
 * regression is exactly what this suite pins against.
 */
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query;
  },
}));

const getLearnerSession = vi.fn();
vi.mock("@/features/auth-learner/lib/session", () => ({
  getLearnerSession: () => getLearnerSession(),
}));

// The route builds its Convex client at module scope from this env var.
process.env.NEXT_PUBLIC_CONVEX_URL ??= "https://example.convex.cloud";

import { getFunctionName } from "convex/server";
import { getAssetUrl } from "../../../../../packages/convex/convex/lms/courses";
import { GET } from "@/app/api/lms/asset/[slug]/[...path]/route";
import { convexCtx, runHandler } from "../support/convexHandlers";

// The generated `api` object is a Proxy that mints a FRESH reference on every
// property access, so neither `===` nor String() works on it (String() throws
// "Cannot convert object to primitive value"). `getFunctionName` is the
// supported way to identify a reference: it yields "lms/courses:getAssetUrl".
// Dispatching on it also pins WHICH query the gate calls: any other one makes
// these tests throw. The stub runs the REAL Convex handler over rows in memory,
// so the rule under test is the one that ships.
const nameOf = (fn: unknown) => getFunctionName(fn as never);

const SECRET = process.env.SERVER_ACTION_SECRET as string;

const SLUG = "curso-publico";
const COURSE_ID = "course_1";
const LEARNER_ID = "learner_1";
const STORAGE_ID = "storage_1";
const MANIFEST_BYTES = "<manifest>real manifest bytes</manifest>";

const SESSION = {
  learnerId: LEARNER_ID,
  email: "learner@example.com",
  type: "individual" as const,
  exp: Math.floor(Date.now() / 1000) + 3600,
};

const COURSE = {
  _id: COURSE_ID,
  slug: SLUG,
  title: "Curso DEI",
  status: "published",
  scoFiles: { "imsmanifest.xml": STORAGE_ID },
};

/** Both request shapes that leaked real bytes in the reproduction. */
const REQUESTS: Array<{ label: string; path: string[] }> = [
  { label: "imsmanifest.xml", path: ["imsmanifest.xml"] },
  {
    label: "content/unidad_01/unidad.html",
    path: ["content", "unidad_01", "unidad.html"],
  },
];

const call = (path: string[]) =>
  GET({} as never, {
    params: Promise.resolve({ slug: SLUG, path }),
  });

/**
 * Wires the happy path: one getAssetUrl call, then a storage fetch.
 * `enrollments` shapes the entitlement under test.
 */
const wire = (
  enrollments: Array<{ courseId: string; status: string; expiresAt?: number }>,
  course: Record<string, unknown> = COURSE
) => {
  const ctx = convexCtx({
    lmsCourses: [course],
    lmsCustomers: [{ _id: LEARNER_ID }],
    lmsEnrollments: enrollments.map((row) => ({
      learnerId: LEARNER_ID,
      ...row,
    })),
  });
  query.mockImplementation((fn: unknown, args: Record<string, unknown>) => {
    const name = nameOf(fn);
    if (name === "lms/courses:getAssetUrl") {
      expect(args.learnerId).toBe(LEARNER_ID);
      return runHandler(getAssetUrl, ctx, args);
    }
    throw new Error(`the gate called an unexpected Convex query: ${name}`);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(MANIFEST_BYTES, { status: 200 }))
  );
};

const consoleError = vi.spyOn(console, "error");

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  consoleError.mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("asset proxy — DENY unauthenticated", () => {
  for (const { label, path } of REQUESTS) {
    it(`refuses ${label} with no learner session`, async () => {
      getLearnerSession.mockResolvedValue(null);
      wire([{ courseId: COURSE_ID, status: "active" }]);

      const res = await call(path);

      expect(res.status).toBe(401);
      expect(await res.text()).toBe("Unauthorized");
      // Nothing is looked up at all: an anonymous caller must not even learn
      // whether the slug resolves.
      expect(query).not.toHaveBeenCalled();
    });
  }

  it("does not authorise a shared cache to keep a denial or the bytes", async () => {
    getLearnerSession.mockResolvedValue(null);
    wire([]);
    const denied = await call(["imsmanifest.xml"]);
    expect(denied.headers.get("Cache-Control")).toBe("no-store");

    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: COURSE_ID, status: "active" }]);
    const served = await call(["imsmanifest.xml"]);
    // `public` here would let Vercel's edge hand the paid bytes to the next
    // caller regardless of the gate.
    expect(served.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(served.headers.get("Cache-Control")).not.toContain("public");
  });
});

describe("asset proxy — DENY authenticated but not enrolled", () => {
  for (const { label, path } of REQUESTS) {
    it(`refuses ${label} for a learner with no enrollment in this course`, async () => {
      getLearnerSession.mockResolvedValue(SESSION);
      wire([]);

      const res = await call(path);

      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
    });
  }

  it("refuses a learner enrolled in a DIFFERENT course", async () => {
    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: "course_other", status: "active" }]);

    const res = await call(["imsmanifest.xml"]);

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("refuses an EXPIRED enrollment", async () => {
    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: COURSE_ID, status: "expired" }]);

    const res = await call(["imsmanifest.xml"]);

    expect(res.status).toBe(404);
  });
});

describe("asset proxy — ALLOW an entitled learner", () => {
  it("serves the manifest bytes for an ACTIVE enrollment", async () => {
    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: COURSE_ID, status: "active" }]);

    const res = await call(["imsmanifest.xml"]);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(await res.text()).toBe(MANIFEST_BYTES);
  });

  it("serves a COMPLETED enrollment — finishing a course does not revoke it", async () => {
    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: COURSE_ID, status: "completed" }]);

    const res = await call(["imsmanifest.xml"]);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(MANIFEST_BYTES);
  });
});

describe("asset proxy — denials leak nothing", () => {
  it("returns the SAME body for course-missing, not-enrolled and asset-missing", async () => {
    getLearnerSession.mockResolvedValue(SESSION);

    // Course does not exist.
    query.mockImplementation((fn: unknown) => {
      const name = nameOf(fn);
      if (name === "lms/courses:getAssetUrl") return Promise.resolve(null);
      throw new Error(`the gate called an unexpected Convex query: ${name}`);
    });
    const noCourse = await call(["imsmanifest.xml"]);

    // Course exists, learner not enrolled.
    wire([]);
    const notEnrolled = await call(["imsmanifest.xml"]);

    // Expired, by status and by date.
    wire([{ courseId: COURSE_ID, status: "expired" }]);
    const expired = await call(["imsmanifest.xml"]);
    wire([{ courseId: COURSE_ID, status: "active", expiresAt: Date.now() - 1 }]);
    const pastDate = await call(["imsmanifest.xml"]);

    // Course not published.
    wire([{ courseId: COURSE_ID, status: "active" }], {
      ...COURSE,
      status: "draft",
    });
    const draft = await call(["imsmanifest.xml"]);

    // Entitled, but the file is not in the package.
    wire([{ courseId: COURSE_ID, status: "active" }]);
    const noAsset = await call(["secret", "does-not-exist.html"]);
    const inherited = await call(["constructor"]);
    const outside = await call(["..", "imsmanifest.xml"]);

    for (const res of [
      noCourse,
      notEnrolled,
      expired,
      pastDate,
      draft,
      noAsset,
      inherited,
      outside,
    ]) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
      expect([...res.headers]).toEqual([...noCourse.headers]);
    }
    // Specifically: the requested path is never reflected back.
    expect(await (await call(["secret", "does-not-exist.html"])).text()).not.toContain(
      "does-not-exist"
    );
  });
});

describe("asset proxy — one Convex call per file", () => {
  beforeEach(() => {
    getLearnerSession.mockResolvedValue(SESSION);
    wire([{ courseId: COURSE_ID, status: "active" }]);
  });

  it("sends the session learner, the secret, the slug and the path, once", async () => {
    await call(["content", "unidad%20uno.html"]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toStrictEqual({
      serverSecret: SECRET,
      learnerId: LEARNER_ID,
      slug: SLUG,
      path: "content/unidad uno.html",
    });
  });

  it("normalizes backslashes before asking for the file", async () => {
    await call(["content\\u1.html"]);
    expect(query.mock.calls[0][1].path).toBe("content/u1.html");
  });

  it.each([undefined, ""])(
    "with SERVER_ACTION_SECRET = %j there is no Convex call and no bytes",
    async (value) => {
      vi.stubEnv("SERVER_ACTION_SECRET", value);
      const res = await call(["imsmanifest.xml"]);
      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.text()).toBe("Internal Server Error");
      expect(query).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it("a Convex failure returns and logs no details", async () => {
    query.mockRejectedValue(
      new Error(
        `[Request ID: abc123] Server Error: {learnerId: "${LEARNER_ID}", serverSecret: "${SECRET}"}`
      )
    );
    const res = await call(["imsmanifest.xml"]);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("Internal Server Error");
    expect(fetch).not.toHaveBeenCalled();

    expect(consoleError).toHaveBeenCalledTimes(1);
    const output = consoleError.mock.calls[0];
    expect(output.every((part) => typeof part === "string")).toBe(true);
    expect(output.join(" ")).toContain("abc123");
    expect(output.join(" ")).not.toContain(SECRET);
    expect(output.join(" ")).not.toContain(LEARNER_ID);
  });
});
