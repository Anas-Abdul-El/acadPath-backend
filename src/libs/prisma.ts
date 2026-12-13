import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { neonEnv } from "../config/env.js";

// Prisma 7 talks to Postgres through a driver adapter. This is a long-running Express
// server, so we use node-postgres (via @prisma/adapter-pg), which keeps a connection pool
// open across requests. DATABASE_URL is Neon's pooled (-pooler / PgBouncer) endpoint.
const adapter = new PrismaPg({ connectionString: neonEnv.postgres.databaseUrl });

export const prisma = new PrismaClient({
  adapter,
  // Prisma's defaults (2 s to get a connection, 5 s to run) are too tight for Neon: a
  // fresh connection takes ~3–4 s (TLS + a suspended compute waking up), and the pool
  // has usually dropped its idle connections by the time a slow request, like catalog
  // extraction, reaches its transaction. That failed with P2028.
  transactionOptions: { maxWait: 15_000, timeout: 30_000 },
});
