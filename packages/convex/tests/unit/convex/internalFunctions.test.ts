/**
 * Lista fija de funciones internas.
 *
 * El registro de Convex marca cada función con `isPublic` o `isInternal`; acá
 * solo se leen esas marcas, sin ejecutar ningún handler. `api` e `internal` son
 * el mismo objeto en runtime, así que el nombre de una referencia no dice por
 * cuál de los dos se llamó: por eso además se revisa el código fuente.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import * as adminUsers from "../../../convex/adminUsers";
import * as alliances from "../../../convex/alliances";
import * as clients from "../../../convex/clients";
import * as lmsAuth from "../../../convex/lms/auth";
import * as lmsCourses from "../../../convex/lms/courses";
import * as lmsScormEvents from "../../../convex/lms/scormEvents";
import * as newsletter from "../../../convex/newsletter";
import * as projectAchievements from "../../../convex/projectAchievements";
import * as projects from "../../../convex/projects";
import * as serviceBlocks from "../../../convex/serviceBlocks";
import * as services from "../../../convex/services";
import * as teamMembers from "../../../convex/teamMembers";
import * as updateUrls from "../../../convex/updateUrls";

type Kind = "query" | "mutation";

interface Registration {
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  isInternal?: boolean;
  isPublic?: boolean;
}

const INTERNAL_FUNCTIONS: Array<[name: string, kind: Kind, fn: unknown]> = [
  ["adminUsers:getCurrentUser", "query", adminUsers.getCurrentUser],
  ["alliances:reorder", "mutation", alliances.reorder],
  ["clients:reorder", "mutation", clients.reorder],
  ["lms/auth:getLearnerById", "query", lmsAuth.getLearnerById],
  ["lms/courses:getById", "query", lmsCourses.getById],
  ["lms/scormEvents:listByEnrollment", "query", lmsScormEvents.listByEnrollment],
  ["newsletter:subscribe", "mutation", newsletter.subscribe],
  ["projectAchievements:add", "mutation", projectAchievements.add],
  ["projectAchievements:listByProject", "query", projectAchievements.listByProject],
  ["projectAchievements:remove", "mutation", projectAchievements.remove],
  ["projectAchievements:reorder", "mutation", projectAchievements.reorder],
  ["projectAchievements:update", "mutation", projectAchievements.update],
  ["projects:reorder", "mutation", projects.reorder],
  ["serviceBlocks:reorder", "mutation", serviceBlocks.reorder],
  ["serviceBlocks:reorderServices", "mutation", serviceBlocks.reorderServices],
  ["services:listPublic", "query", services.listPublic],
  ["services:reorder", "mutation", services.reorder],
  ["teamMembers:canDelete", "query", teamMembers.canDelete],
  ["updateUrls:updateAllUrls", "mutation", updateUrls.updateAllUrls],
  ["updateUrls:updateAllianceUrls", "mutation", updateUrls.updateAllianceUrls],
  ["updateUrls:updateClientUrls", "mutation", updateUrls.updateClientUrls],
];

const CONVEX_DIR = path.resolve(__dirname, "../../../convex");

const sources = readdirSync(CONVEX_DIR, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !file.includes("_generated"))
  .map((file) => ({
    file: file.replace(/\\/g, "/"),
    text: readFileSync(path.join(CONVEX_DIR, file), "utf8"),
  }));

/** `lms/auth:getLearnerById` -> coincide con `api.lms.auth.getLearnerById`. */
function publicReference(name: string): RegExp {
  const parts = name.split(/[/:]/);
  return new RegExp(`(?<![\\w.])api\\s*\\.\\s*${parts.join("\\s*\\.\\s*")}\\b`);
}

describe("funciones internas", () => {
  it("la lista tiene 21 funciones, sin repetir", () => {
    expect(new Set(INTERNAL_FUNCTIONS.map(([name]) => name)).size).toBe(21);
    expect(new Set(INTERNAL_FUNCTIONS.map(([, , fn]) => fn)).size).toBe(21);
  });

  it.each(INTERNAL_FUNCTIONS)("%s es una %s interna", (_name, kind, fn) => {
    const { isQuery, isMutation, isAction, isInternal, isPublic } =
      fn as Registration;

    expect({ isQuery, isMutation, isAction, isInternal, isPublic }).toEqual({
      isQuery: kind === "query" ? true : undefined,
      isMutation: kind === "mutation" ? true : undefined,
      isAction: undefined,
      isInternal: true,
      isPublic: undefined,
    });
  });

  it("el control del código fuente reconoce una referencia por api", () => {
    const pattern = publicReference("lms/auth:getLearnerById");
    expect(pattern.test("api.lms.auth.getLearnerById")).toBe(true);
    expect(pattern.test("api\n  .lms.auth\n  .getLearnerById")).toBe(true);
    expect(pattern.test("internal.lms.auth.getLearnerById")).toBe(false);
    expect(sources.length).toBeGreaterThan(20);
  });

  it.each(INTERNAL_FUNCTIONS)(
    "ningún módulo de Convex llama a %s por api",
    (name) => {
      const pattern = publicReference(name);
      expect(
        sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file)
      ).toEqual([]);
    }
  );
});
