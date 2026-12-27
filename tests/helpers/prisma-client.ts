// Stands in for src/generated/prisma/client.ts (see moduleNameMapper in jest.config.ts):
// the same enums and Prisma namespace, without the PrismaClient that opens connections.
export * from "../../src/generated/prisma/enums";
export * as Prisma from "../../src/generated/prisma/internal/prismaNamespace";

export class PrismaClient {
  constructor() {
    throw new Error("Tests must mock src/libs/prisma instead of connecting to a database");
  }
}
