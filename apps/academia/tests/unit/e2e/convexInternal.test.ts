/**
 * Ayudante de los e2e para leer una query interna. La CLI está simulada: no se
 * ejecuta ningún comando ni se llama a ningún entorno.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { execFileSync } = vi.hoisted(() => ({
  execFileSync:
    vi.fn<
      (
        file: string,
        args: string[],
        options: { cwd: string; env: Record<string, string | undefined> }
      ) => string
    >(),
}));
vi.mock("node:child_process", () => ({
  execFileSync,
  default: { execFileSync },
}));

import { internal } from "@zephyra/convex/_generated/api";
import {
  requireDevDeployment,
  runInternalQuery,
} from "../../e2e/support/convexInternal";

const URL = "https://test-name-123.convex.cloud";

describe("requireDevDeployment", () => {
  it.each([
    [URL, "dev:test-name-123"],
    [`${URL}/`, "dev:test-name-123 # team: t, project: p"],
    ["https://test-name-123.eu-west-1.convex.cloud", "dev:test-name-123"],
  ])("acepta %s con %s", (url, deployment) => {
    expect(requireDevDeployment(url, deployment)).toBe("test-name-123");
  });

  it.each([
    ["sin CONVEX_DEPLOYMENT", undefined],
    ["de producción", "prod:test-name-123"],
    ["de otro deployment", "dev:other-name-456"],
    ["sin tipo", "test-name-123"],
  ])("rechaza un CONVEX_DEPLOYMENT %s", (_case, deployment) => {
    expect(() => requireDevDeployment(URL, deployment)).toThrow(
      /CONVEX_DEPLOYMENT/
    );
  });

  it.each([undefined, "", "https://example.com"])(
    "rechaza la URL %s",
    (url) => {
      expect(() => requireDevDeployment(url, "dev:test-name-123")).toThrow(
        /NEXT_PUBLIC_CONVEX_URL/
      );
    }
  );
});

describe("runInternalQuery", () => {
  beforeEach(() => {
    execFileSync.mockReset();
  });

  it("ejecuta la query interna en el deployment indicado y devuelve su resultado", () => {
    const events = [{ element: "__commit__", value: "commit-0", timestamp: 1 }];
    execFileSync.mockReturnValue(`${JSON.stringify(events, null, 2)}\n`);
    const args = {
      learnerId: "learner-1" as never,
      enrollmentId: "enrollment-1" as never,
    };

    expect(
      runInternalQuery(
        "test-name-123",
        internal.lms.scormEvents.listByEnrollment,
        args
      )
    ).toEqual(events);

    expect(execFileSync).toHaveBeenCalledTimes(1);
    const [file, cliArgs, options] = execFileSync.mock.calls[0];
    expect(file).toBe(process.execPath);
    expect(existsSync(cliArgs[0])).toBe(true);
    expect(cliArgs.slice(1)).toEqual([
      "run",
      "--deployment-name",
      "test-name-123",
      "lms/scormEvents:listByEnrollment",
      JSON.stringify(args),
    ]);
    expect(existsSync(path.join(options.cwd, "playwright.config.ts"))).toBe(
      true
    );
    expect(options.env).toMatchObject({
      CONVEX_DEPLOYMENT: "dev:test-name-123",
      CONVEX_DEPLOY_KEY: "",
      CONVEX_SELF_HOSTED_URL: "",
      CONVEX_SELF_HOSTED_ADMIN_KEY: "",
    });
  });

  it("si la CLI falla, el error no se oculta", () => {
    execFileSync.mockImplementation(() => {
      throw new Error("la CLI falló");
    });

    expect(() =>
      runInternalQuery(
        "test-name-123",
        internal.lms.scormEvents.listByEnrollment,
        { learnerId: "l" as never, enrollmentId: "e" as never }
      )
    ).toThrow("la CLI falló");
  });
});

describe("scorm-player-premise.spec.ts", () => {
  it("comprueba el deployment antes de abrir una página y lee los eventos con la referencia interna", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../e2e/scorm-player-premise.spec.ts"),
      "utf8"
    );
    const check = source.indexOf("= requireDevDeployment(");

    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(source.indexOf("page.goto("));
    expect(source).toMatch(
      /runInternalQuery\(\s*deployment,\s*internal\.lms\.scormEvents\.listByEnrollment,/
    );
    expect(source).not.toMatch(/\btest\.(skip|fixme|fail)\b/);
  });
});
