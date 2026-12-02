/**
 * Lectura de una query interna de Convex desde un e2e local.
 *
 * Una función interna no se puede llamar con ConvexHttpClient: se ejecuta con
 * `convex run`, que usa la sesión de la CLI (mismo mecanismo que
 * org-seats.spec.ts). La CLI elige el deployment por su cuenta, así que acá se
 * fija el mismo que usa la app y se exige que sea de desarrollo.
 *
 * Sin shell y con la CLI instalada en el workspace: los argumentos llegan tal
 * cual en cualquier sistema y no se descarga nada.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";

const ACADEMIA_ROOT = path.resolve(__dirname, "../../..");

/**
 * Nombre del deployment que usa la app. Falla si no es una URL de Convex o si
 * CONVEX_DEPLOYMENT no es ese mismo deployment de desarrollo.
 */
export function requireDevDeployment(
  convexUrl: string | undefined,
  convexDeployment: string | undefined
): string {
  const name = convexUrl?.match(
    /^https:\/\/([a-z0-9-]+)\.(?:[a-z0-9-]+\.)?convex\.cloud\/?$/
  )?.[1];
  if (!name) {
    throw new Error(
      "NEXT_PUBLIC_CONVEX_URL tiene que ser la URL de un deployment de Convex."
    );
  }
  // La CLI escribe el nombre seguido de un comentario (`dev:x # team: ...`).
  if (convexDeployment?.split("#")[0].trim() !== `dev:${name}`) {
    throw new Error(
      "CONVEX_DEPLOYMENT tiene que ser de desarrollo (dev:...) y apuntar al " +
        "mismo deployment que NEXT_PUBLIC_CONVEX_URL."
    );
  }
  return name;
}

export function runInternalQuery<
  Query extends FunctionReference<"query", "internal">,
>(
  deployment: string,
  query: Query,
  args: FunctionArgs<Query>
): FunctionReturnType<Query> {
  const cli = path.join(
    path.dirname(
      createRequire(path.join(ACADEMIA_ROOT, "package.json")).resolve(
        "convex/package.json"
      )
    ),
    "bin/main.js"
  );
  const output = execFileSync(
    process.execPath,
    [
      cli,
      "run",
      "--deployment-name",
      deployment,
      getFunctionName(query),
      JSON.stringify(args),
    ],
    {
      cwd: ACADEMIA_ROOT,
      encoding: "utf8",
      // El registro de eventos crece con cada corrida y supera el límite de 1 MB.
      maxBuffer: 256 * 1024 * 1024,
      env: {
        ...process.env,
        CONVEX_DEPLOYMENT: `dev:${deployment}`,
        // Vacías y no ausentes: así .env.local tampoco las puede definir. Con
        // cualquiera de ellas la CLI elegiría otro deployment.
        CONVEX_DEPLOY_KEY: "",
        CONVEX_SELF_HOSTED_URL: "",
        CONVEX_SELF_HOSTED_ADMIN_KEY: "",
      },
    }
  );
  return JSON.parse(output) as FunctionReturnType<Query>;
}
