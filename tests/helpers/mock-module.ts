// The ESM version of jest.mock(); @types/jest doesn't declare it yet.
type EsmJest = typeof jest & {
  unstable_mockModule: (path: string, factory: () => unknown) => void;
};

const esmJest = import.meta.jest as EsmJest;

/**
 * Replaces an app module, given its path inside src (e.g. "libs/prisma.js").
 * Call it before importing (with `await import(...)`) anything that uses the module.
 */
export const mockModule = (path: string, exports: Record<string, unknown>) =>
  esmJest.unstable_mockModule(`../../src/${path}`, () => exports);
