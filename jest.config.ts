import type { Config } from "jest";

// ts-jest needs the TypeScript compiler API, which TypeScript 7 no longer ships.
// @swc/jest only strips types, so run `tsc --noEmit` for type checking.
const config: Config = {
  testEnvironment: "node",
  modulePathIgnorePatterns: ["<rootDir>/.claude/", "<rootDir>/dist/"],
  transform: {
    "^.+\\.ts$": "@swc/jest",
  },
  // Source files import siblings as "./file.js" (ESM style); point Jest at the .ts file.
  moduleNameMapper: {
    // The generated client uses import.meta, which Jest's CommonJS mode can't run.
    "/generated/prisma/client(\\.js)?$": "<rootDir>/tests/helpers/prisma-client.ts",
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  moduleFileExtensions: ["ts", "js"],
  testMatch: ["**/__tests__/**/*.test.ts", "**/*.test.ts"],
  // Sets the environment variables that config modules validate at import time.
  setupFiles: ["<rootDir>/tests/setupEnv.ts"],
};

export default config;
