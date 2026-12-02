/**
 * Datos de los cursos en las pantallas, del handler de Convex al HTML.
 *
 * Las páginas son server components: se ejecutan y se renderizan a HTML
 * estático. El cliente de Convex corre los handlers reales sobre una fila con
 * todos los campos, así que lo que se revisa es lo que recibe la página, lo
 * que pasa a los componentes de cliente y lo que termina en el HTML.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";
import * as courses from "../../../../../packages/convex/convex/lms/courses";
import * as enrollments from "../../../../../packages/convex/convex/lms/enrollments";
import { convexCtx, runHandler } from "../support/convexHandlers";

const { query, getLearnerSession } = vi.hoisted(() => {
  // Las páginas leen estas variables al cargarse.
  process.env.NEXT_PUBLIC_APP_URL ??= "https://academia.test";
  process.env.NEXT_PUBLIC_CONVEX_URL ??= "https://example.convex.cloud";
  return { query: vi.fn(), getLearnerSession: vi.fn() };
});
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = query;
  },
}));
vi.mock("@/features/auth-learner/lib/session", () => ({
  getLearnerSession: () => getLearnerSession(),
}));
vi.mock("@/features/lms-checkout/components/BuyButton", () => ({
  BuyButton: ({ courseId }: { courseId: string }) => (
    <button data-course={courseId} />
  ),
}));
vi.mock("@/app/(public)/cursos/[slug]/player/ScormPlayer", () => ({
  ScormPlayer: (props: Record<string, unknown>) => (
    <div data-props={JSON.stringify(props)} />
  ),
}));

import HomePage from "@/app/(public)/page";
import CatalogPage from "@/app/(public)/cursos/page";
import CoursePage, {
  generateMetadata,
} from "@/app/(public)/cursos/[slug]/page";
import PlayerPage from "@/app/(public)/cursos/[slug]/player/page";
import TeamCatalogPage from "@/app/(empresa)/empresa/cursos/page";

const HIDDEN = {
  campusCourseId: "oculto-campus",
  coverStorageId: "portada",
  scormStorageId: "oculto-zip",
  scoFiles: { "content/u1.html": "oculto-archivo" },
  manifest: "oculto-manifiesto",
  deletedBy: "oculto-cuenta",
  campoFuturo: "oculto-futuro",
};

const COURSE = {
  _id: "course-1",
  title: "Curso de prueba",
  slug: "curso-de-prueba",
  description: "<p>Descripción escrita</p>",
  topic: "liderazgo",
  status: "published",
  scoStructure: {
    organizations: {
      title: "Curso de prueba",
      items: [{ identifier: "I1", identifierref: "R1", title: "Módulo uno" }],
    },
    resources: [
      { identifier: "R1", href: "content/u1.html", scormType: "sco" },
    ],
  },
  entryPoint: "content/u1.html",
  priceUsd: 10,
  isPurchasable: true,
  createdAt: 1,
  updatedAt: 2,
  ...HIDDEN,
};

const LEARNER_ID = "learner-1";
const ENROLLMENT = {
  _id: "enrollment-1",
  learnerId: LEARNER_ID,
  courseId: COURSE._id,
  status: "active",
};

const HANDLERS: Record<string, unknown> = {
  "lms/courses:listPublished": courses.listPublished,
  "lms/courses:listPublishedByTopic": courses.listPublishedByTopic,
  "lms/courses:listPublishedTopics": courses.listPublishedTopics,
  "lms/courses:getBySlug": courses.getBySlug,
  "lms/enrollments:getMyEnrollment": enrollments.getMyEnrollment,
};

const params = Promise.resolve({ slug: COURSE.slug });
const COVER = "https://files.test/portada";

/** Todas las respuestas que recibieron las páginas. */
let replies: unknown[];

beforeEach(() => {
  replies = [];
  getLearnerSession.mockReset().mockResolvedValue(null);
  const ctx = convexCtx({
    lmsCourses: [COURSE],
    lmsEnrollments: [ENROLLMENT],
  });
  query
    .mockReset()
    .mockImplementation(
      async (reference: never, args: Record<string, unknown>) => {
        const name = getFunctionName(reference);
        if (!(name in HANDLERS)) {
          throw new Error(`consulta no prevista: ${name}`);
        }
        const reply = await runHandler(HANDLERS[name], ctx, args);
        replies.push(reply);
        return reply;
      }
    );
});

const expectNothingHidden = (html: string) => {
  expect(replies.length).toBeGreaterThan(0);
  for (const text of [html, JSON.stringify(replies)]) {
    expect(text).not.toContain("oculto-");
    for (const field of Object.keys(HIDDEN)) {
      expect(text).not.toContain(field);
    }
  }
};

const render = async (page: Promise<ReactNode>) => {
  const element = await page;
  expect(isValidElement(element)).toBe(true);
  return renderToStaticMarkup(element);
};

/** next/image pone la URL codificada dentro de /_next/image. */
const expectCover = (html: string) =>
  expect(html).toContain(encodeURIComponent(COVER));

describe("pantallas de cursos", () => {
  it.each<[string, () => Promise<ReactNode>, number]>([
    ["la home", () => HomePage(), 2],
    [
      "el catálogo",
      () => CatalogPage({ searchParams: Promise.resolve({}) }),
      1,
    ],
    [
      "el catálogo por temática",
      () => CatalogPage({ searchParams: Promise.resolve({ tema: "liderazgo" }) }),
      1,
    ],
    ["la ficha", () => CoursePage({ params }), 1],
  ])("%s muestra la portada, sin consultas de más", async (_name, page, calls) => {
    const html = await render(page());
    expect(html).toContain("Curso de prueba");
    expect(html).toContain("Descripción escrita");
    expect(html).toContain("1 módulo");
    expectCover(html);
    expectNothingHidden(html);
    expect(query).toHaveBeenCalledTimes(calls);
  });

  it("la ficha conserva el precio, la compra y los metadatos", async () => {
    getLearnerSession.mockResolvedValue({
      learnerId: "learner-2",
      type: "individual",
    });
    const html = await render(CoursePage({ params }));
    expect(html).toContain('data-course="course-1"');
    expect(html).toMatch(/10/);
    expectNothingHidden(html);

    const metadata = await generateMetadata({ params });
    expect(metadata.openGraph?.images).toEqual([
      { url: COVER, alt: "Curso de prueba" },
    ]);
    expectNothingHidden(JSON.stringify(metadata));
  });

  it("el reproductor recibe los módulos y el punto de entrada", async () => {
    getLearnerSession.mockResolvedValue({ learnerId: LEARNER_ID });
    const element = (await PlayerPage({ params })) as {
      props: Record<string, unknown>;
    };
    expect(element.props).toEqual({
      learnerId: LEARNER_ID,
      courseId: "course-1",
      enrollmentId: "enrollment-1",
      slug: COURSE.slug,
      courseTitle: "Curso de prueba",
      entryPoint: "content/u1.html",
      units: [
        { scoId: "I1", title: "Módulo uno", href: "content/u1.html" },
      ],
    });
    expectNothingHidden(renderToStaticMarkup(element as never));
  });

  it("el catálogo para equipos conserva el curso y su precio", async () => {
    getLearnerSession.mockResolvedValue({
      learnerId: LEARNER_ID,
      type: "org_admin",
    });
    const html = await render(TeamCatalogPage());
    expect(html).toContain('href="/empresa/cursos/curso-de-prueba"');
    expectNothingHidden(html);
  });
});
