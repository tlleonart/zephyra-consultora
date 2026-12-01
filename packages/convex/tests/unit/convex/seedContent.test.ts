/**
 * Visibilidad de las funciones de convex/seedContent.ts.
 *
 * Son utilidades de mantenimiento y se registran como internas. El registro de
 * Convex marca cada función con `isPublic` o `isInternal`; acá solo se leen
 * esas marcas, sin ejecutar ningún handler.
 */
import { describe, it, expect } from "vitest";
import { clearAll, seedAll } from "../../../convex/seedContent";

interface Registration {
  isMutation?: boolean;
  isInternal?: boolean;
  isPublic?: boolean;
}

describe("seedContent: visibilidad de las funciones", () => {
  it.each([
    ["seedAll", seedAll],
    ["clearAll", clearAll],
  ])("%s es una mutation interna", (_name, fn) => {
    const { isMutation, isInternal, isPublic } = fn as unknown as Registration;

    expect({ isMutation, isInternal, isPublic }).toEqual({
      isMutation: true,
      isInternal: true,
      isPublic: undefined,
    });
  });
});
