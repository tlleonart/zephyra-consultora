/**
 * tests/cross-host/demo-loop.spec.ts no pertenece a ningún workspace y ninguna
 * suite lo levanta. Acá se carga con un `test` de Playwright simulado para
 * comprobar que lee la cuenta del entorno y que, si falta, falla antes de abrir
 * una página. No hay navegador ni se llama a ningún entorno.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

const SPEC = path.resolve(
  __dirname,
  "../../../../../tests/cross-host/demo-loop.spec.ts"
);
const source = readFileSync(SPEC, "utf8");

type Body = (fixtures: { page: unknown }) => Promise<void>;

function loadSpec(): Body {
  const bodies: Body[] = [];
  const test = Object.assign(
    (_title: string, body: Body) => {
      bodies.push(body);
    },
    { describe: (_title: string, define: () => void) => define() }
  );
  const nodeRequire = createRequire(SPEC);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  new Function("require", "exports", "__dirname", outputText)(
    (id: string) =>
      id === "@playwright/test" ? { test, expect } : nodeRequire(id),
    {},
    path.dirname(SPEC)
  );

  expect(bodies).toHaveLength(1);
  return bodies[0];
}

function makePage() {
  const fill = vi.fn<(value: string) => Promise<void>>(async () => {});
  const page = {
    on: vi.fn(),
    goto: vi.fn<(url: string) => Promise<void>>(async () => {}),
    locator: vi.fn(() => ({ fill })),
    getByRole: vi.fn(() => ({
      click: async () => {
        throw new Error("fin de la prueba");
      },
    })),
  };
  return { page, fill };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("demo-loop: variables de entorno", () => {
  it.each([
    ["faltan las dos", undefined, undefined, /E2E_ADMIN_EMAIL.*E2E_ADMIN_PASSWORD/],
    ["falta el mail", undefined, "test-value", /E2E_ADMIN_EMAIL/],
    ["falta la contraseña", "e2e@example.com", undefined, /E2E_ADMIN_PASSWORD/],
    ["están vacías", "", "", /E2E_ADMIN_EMAIL.*E2E_ADMIN_PASSWORD/],
    ["son espacios", " ", " ", /E2E_ADMIN_EMAIL.*E2E_ADMIN_PASSWORD/],
  ])("si %s, falla antes de abrir una página", async (_case, email, password, message) => {
    vi.stubEnv("E2E_ADMIN_EMAIL", email);
    vi.stubEnv("E2E_ADMIN_PASSWORD", password);
    const { page, fill } = makePage();

    const error = await loadSpec()({ page }).then(
      () => null,
      (reason: Error) => reason
    );

    // Un booleano: si falla, la salida no muestra los valores usados.
    expect(message.test(error?.message ?? "")).toBe(true);
    expect(page.goto.mock.calls.length).toBe(0);
    expect(page.locator.mock.calls.length).toBe(0);
    expect(fill.mock.calls.length).toBe(0);
  });

  it("con las variables, usa esos valores en el login", async () => {
    vi.stubEnv("E2E_ADMIN_EMAIL", "e2e@example.com");
    vi.stubEnv("E2E_ADMIN_PASSWORD", "test-value");
    const { page, fill } = makePage();

    await expect(loadSpec()({ page })).rejects.toThrow("fin de la prueba");

    expect(page.goto).toHaveBeenCalledWith("/login");
    expect(fill.mock.calls).toEqual([["e2e@example.com"], ["test-value"]]);
  });

  it("la cuenta se lee solo del entorno", () => {
    expect(/[\w.+-]+@[\w-]+\.[a-z]/i.test(source)).toBe(false);
    expect(
      /process\.env(?:\.E2E_\w+|\[[^\]]+\])\s*(?:\?\?|\|\|)/.test(source)
    ).toBe(false);
    expect(/\btest\.(skip|fixme|fail)\b/.test(source)).toBe(false);
  });
});
