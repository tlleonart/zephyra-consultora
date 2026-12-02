/**
 * Reproductor + API de SCORM + proxy de archivos, sin navegador ni Convex.
 *
 * Corre el ScormPlayer real con scorm-again. El test hace de paquete: toma la
 * API de `window`, la inicializa, guarda, confirma y termina. Los eventos van
 * a una mutation simulada, así que no se escribe en ningún lado. El `src` del
 * iframe se pide a la ruta real, que usa el handler real de getAssetUrl.
 *
 * Este workspace no tiene DOM: los hooks de React se reemplazan por una
 * versión mínima que alcanza para ejecutar un solo componente.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { getFunctionName } from "convex/server";
import { getAssetUrl } from "../../../../../packages/convex/convex/lms/courses";
import { convexCtx, runHandler } from "../support/convexHandlers";

const { hooks, query, recordScormEvent, getLearnerSession } = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CONVEX_URL ??= "https://example.convex.cloud";

  interface Slot {
    value?: unknown;
    deps?: unknown[];
    cleanup?: (() => void) | void;
  }
  let slots: Slot[] = [];
  let index = 0;
  let dirty = false;
  let effects: Array<() => void> = [];

  const next = () => (slots[index++] ??= {});
  const changed = (slot: Slot, deps?: unknown[]) =>
    !slot.deps || !deps || deps.some((dep, i) => dep !== slot.deps![i]);

  const useMemo = (create: () => unknown, deps: unknown[]) => {
    const slot = next();
    if (changed(slot, deps)) Object.assign(slot, { value: create(), deps });
    return slot.value;
  };

  return {
    hooks: {
      react: {
        useMemo,
        useCallback: (fn: unknown, deps: unknown[]) => useMemo(() => fn, deps),
        useRef: (value: unknown) => useMemo(() => ({ current: value }), []),
        useState: (initial: unknown) => {
          const slot = next();
          if (!("value" in slot)) slot.value = initial;
          const set = (update: unknown) => {
            const value =
              typeof update === "function" ? update(slot.value) : update;
            if (value !== slot.value) {
              slot.value = value;
              dirty = true;
            }
          };
          return [slot.value, set];
        },
        useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
          const slot = next();
          if (!changed(slot, deps)) return;
          slot.deps = deps;
          effects.push(() => {
            slot.cleanup?.();
            slot.cleanup = run();
          });
        },
      },
      /** Renderiza hasta que el estado deja de cambiar. */
      render: <T,>(component: () => T): T => {
        for (let pass = 0; pass < 20; pass++) {
          index = 0;
          dirty = false;
          effects = [];
          const output = component();
          effects.forEach((effect) => effect());
          if (!dirty) return output;
        }
        throw new Error("el componente no se estabiliza");
      },
      unmount: () => {
        slots.forEach((slot) => slot.cleanup?.());
        slots = [];
      },
    },
    query: vi.fn(),
    recordScormEvent: vi.fn(),
    getLearnerSession: vi.fn(),
  };
});

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...hooks.react,
}));
vi.mock("convex/react", () => ({
  useMutation: () => recordScormEvent,
  useQuery: () => ({ scoStates: { SCO1: { suspendData: "guardado-antes" } } }),
}));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query;
  },
}));
vi.mock("@/features/auth-learner/lib/session", () => ({
  getLearnerSession: () => getLearnerSession(),
}));

import { ScormPlayer } from "@/app/(public)/cursos/[slug]/player/ScormPlayer";
import { GET } from "@/app/api/lms/asset/[slug]/[...path]/route";

const SLUG = "curso-de-prueba";
const LEARNER_ID = "learner-1";
const ENROLLMENT_ID = "enrollment-1";
const UNITS = [
  { scoId: "SCO1", title: "Uno", href: "content/unidad uno.html" },
  { scoId: "SCO2", title: "Dos", href: "content/u2.html" },
];

const player = () =>
  ScormPlayer({
    learnerId: LEARNER_ID as never,
    courseId: "course-1" as never,
    enrollmentId: ENROLLMENT_ID as never,
    slug: SLUG,
    courseTitle: "Curso de prueba",
    entryPoint: UNITS[0].href,
    units: UNITS,
  });

type Element = ReactElement<Record<string, unknown>>;

const findAll = (node: ReactNode, type: string): Element[] => {
  if (Array.isArray(node)) return node.flatMap((n) => findAll(n, type));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [
    ...(element.type === type ? [element] : []),
    ...findAll(element.props.children as ReactNode, type),
  ];
};

/** Pide el `src` del iframe como lo hace el navegador. */
const requestFrame = (src: string) => {
  const prefix = `/api/lms/asset/${SLUG}/`;
  expect(src.startsWith(prefix)).toBe(true);
  return GET({} as never, {
    params: Promise.resolve({
      slug: SLUG,
      path: src.slice(prefix.length).split("/"),
    }),
  });
};

const wire = (status: string) => {
  const ctx = convexCtx({
    lmsCourses: [
      {
        _id: "course-1",
        slug: SLUG,
        status: "published",
        scoFiles: {
          "content/unidad uno.html": "archivo-1",
          "content/u2.html": "archivo-2",
        },
      },
    ],
    lmsCustomers: [{ _id: LEARNER_ID }],
    lmsEnrollments: [
      { learnerId: LEARNER_ID, courseId: "course-1", status },
    ],
  });
  query.mockImplementation((reference: never, args: Record<string, unknown>) => {
    expect(getFunctionName(reference)).toBe("lms/courses:getAssetUrl");
    return runHandler(getAssetUrl, ctx, args);
  });
};

beforeEach(() => {
  recordScormEvent.mockReset();
  query.mockReset();
  getLearnerSession.mockReset().mockResolvedValue({ learnerId: LEARNER_ID });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response(`contenido de ${url}`))
  );
});

afterEach(() => {
  hooks.unmount();
  vi.unstubAllGlobals();
});

describe("reproductor con la API de SCORM simulada", () => {
  it.each(["active", "completed"])(
    "con inscripción %s carga cada módulo por el proxy",
    async (status) => {
      wire(status);
      let tree = hooks.render(player);

      for (const [index, storageId] of ["archivo-1", "archivo-2"].entries()) {
        if (index > 0) {
          const tabs = findAll(tree, "button").filter(
            (button) => button.props.role === "tab"
          );
          (tabs[index].props.onClick as () => void)();
          tree = hooks.render(player);
        }
        const [frame] = findAll(tree, "iframe");
        const res = await requestFrame(frame.props.src as string);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
        expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
        expect(await res.text()).toBe(
          `contenido de https://files.test/${storageId}`
        );
      }
      expect(query).toHaveBeenCalledTimes(2);
      expect(recordScormEvent).not.toHaveBeenCalled();
    }
  );

  it("con inscripción vencida el archivo responde 404", async () => {
    wire("expired");
    const [frame] = findAll(hooks.render(player), "iframe");
    const res = await requestFrame(frame.props.src as string);
    expect(res.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("el paquete retoma, guarda, confirma y termina", () => {
    wire("active");
    hooks.render(player);
    const api = (window as unknown as { API: Record<string, (...a: string[]) => string> }).API;

    expect(api.LMSInitialize("")).toBe("true");
    expect(api.LMSGetValue("cmi.suspend_data")).toBe("guardado-antes");
    expect(api.LMSSetValue("cmi.core.lesson_status", "incomplete")).toBe("true");
    expect(api.LMSCommit("")).toBe("true");
    expect(api.LMSFinish("")).toBe("true");

    const events = recordScormEvent.mock.calls.map(([event]) => event);
    expect(events).toContainEqual({
      learnerId: LEARNER_ID,
      enrollmentId: ENROLLMENT_ID,
      scoId: "SCO1",
      element: "cmi.core.lesson_status",
      value: "incomplete",
      commitId: "commit-0",
    });
    const elements = events.map((event) => event.element);
    expect(elements).toContain("__commit__");
    expect(elements).toContain("__finish__");
    for (const event of events) {
      expect(event).toMatchObject({
        learnerId: LEARNER_ID,
        enrollmentId: ENROLLMENT_ID,
        scoId: "SCO1",
      });
    }
    expect(query).not.toHaveBeenCalled();
  });
});
