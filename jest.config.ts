import type { Config } from "jest";

// ts-jest needs the TypeScript compiler API, which TypeScript 7 no longer ships.
// @swc/jest only strips types, so run `tsc --noEmit` for type checking.
const config: Config = {
  testEnvironment: "node",
  // Run the tests as real ES modules, like the app: the generated Prisma client uses import.meta.
  extensionsToTreatAsEsm: [".ts"],
  // Fake environment variables, so tests never use the real database, storage, SMTP or AI keys.
  setupFiles: ["<rootDir>/tests/helpers/env.ts"],
  modulePathIgnorePatterns: ["<rootDir>/.claude/", "<rootDir>/dist/"],
  transform: {
    "^.+\\.ts$": "@swc/jest",
  },
  // Source files import siblings as "./file.js" (ESM style); point Jest at the .ts file.
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  moduleFileExtensions: ["ts", "js"],
  testMatch: ["**/__tests__/**/*.test.ts", "**/*.test.ts"],
  // Sets the environment variables that config modules validate at import time.
  setupFiles: ["<rootDir>/tests/setupEnv.ts"],
};

export default config;
