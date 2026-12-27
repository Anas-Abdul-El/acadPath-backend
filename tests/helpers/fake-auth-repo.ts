import type * as authRepo from "../../src/repositories/auth.repo.js";

type PendingRow = authRepo.PendingRegistrationInput & { id: string; sentAt: Date };
type UserRow = NonNullable<Awaited<ReturnType<typeof authRepo.getUserByEmail>>>;
type SessionRow = NonNullable<Awaited<ReturnType<typeof authRepo.getSessionById>>>;

/** An in-memory stand-in for auth.repo.ts, so the whole auth flow runs without a database. */
const createFakeAuthRepo = () => {
  const users = new Map<string, UserRow>();
  const pending = new Map<string, PendingRow>();
  const sessions = new Map<string, SessionRow>();
  let nextId = 1;

  const publicUser = ({ passwordHash: _, isDeleted: __, ...user }: UserRow) => user;
  const endSessions = (userId: string) => {
    for (const session of sessions.values())
      if (session.userId === userId) sessions.delete(session.id);
  };

  const repo: typeof authRepo = {
    getUserByEmail: async (email) =>
      [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null,
    getUserById: async (id) => {
      const user = users.get(id);
      return user && !user.isDeleted ? publicUser(user) : null;
    },
    getPasswordHash: async (id) => {
      const user = users.get(id);
      return user && !user.isDeleted ? user.passwordHash : null;
    },
    updatePassword: async (id, passwordHash) => {
      const user = users.get(id);
      if (user) user.passwordHash = passwordHash;
      endSessions(id);
    },
    softDeleteUser: async (id) => {
      const user = users.get(id);
      if (user) user.isDeleted = true;
      endSessions(id);
    },

    createSession: async (id, userId, refreshTokenHash) => {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 60_000);
      sessions.set(id, { id, userId, refreshTokenHash, expiresAt, createdAt: now, lastUsedAt: now });
    },
    getSessionById: async (id) => {
      const session = sessions.get(id);
      return session ? { ...session } : null;
    },
    deleteSession: async (id) => void sessions.delete(id),
    updateToken: async (id, oldHash, newHash) => {
      const session = sessions.get(id);
      if (session?.refreshTokenHash !== oldHash) return false;
      session.refreshTokenHash = newHash;
      return true;
    },

    getPendingRegistrationByEmail: async (email) =>
      [...pending.values()].find((p) => p.email === email) ?? null,
    getPendingRegistrationByTokenHash: async (tokenHash) =>
      [...pending.values()].find((p) => p.tokenHash === tokenHash) ?? null,
    upsertPendingRegistration: async (data) => {
      const id = [...pending.values()].find((p) => p.email === data.email)?.id ?? `pending-${nextId++}`;
      pending.set(id, { ...data, id, sentAt: new Date() });
    },
    updatePendingToken: async (id, tokenHash, expiresAt) => {
      const row = pending.get(id);
      if (row) Object.assign(row, { tokenHash, expiresAt, sentAt: new Date() });
    },
    deleteExpiredPendingRegistrations: async () => {
      for (const row of pending.values()) if (row.expiresAt < new Date()) pending.delete(row.id);
    },
    completeRegistration: async (id, tokenHash) => {
      const row = pending.get(id);
      if (row?.tokenHash !== tokenHash) return null;
      pending.delete(id);
      const user: UserRow = {
        id: `user-${nextId++}`,
        email: row.email,
        name: row.name,
        passwordHash: row.passwordHash,
        role: "STUDENT",
        emailVerified: true,
        isDeleted: false,
      };
      users.set(user.id, user);
      return publicUser(user);
    },
  };

  const clear = () => [users, pending, sessions].forEach((table) => table.clear());
  return { repo, users, pending, sessions, clear };
};

/** One shared instance: jest.mock() hands its repo to the app, and the test inspects its tables. */
export const fakeDb = createFakeAuthRepo();
