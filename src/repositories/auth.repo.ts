import { authConfig } from "../config/auth.js";
import { UserRole, type User } from "../generated/prisma/client.js";
import { prisma } from "../libs/prisma.js";
import type { PublicUser } from "../types/auth.dto.js";

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  emailVerified: true,
} as const;

// Includes deleted accounts, so sign-up still sees the email as taken; login checks isDeleted.
export const getUserByEmail = async (email: string) => {
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { ...publicUserSelect, passwordHash: true, isDeleted: true },
  });
};

export const getPasswordHash = async (id: User["id"]) => {
  const user = await prisma.user.findUnique({
    where: { id, isDeleted: false },
    select: { passwordHash: true },
  });
  return user?.passwordHash ?? null;
};

// Saves the new password and ends every session, so a stolen session stops working.
export const updatePassword = async (id: User["id"], passwordHash: string) => {
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId: id } }),
  ]);
};

// Soft delete: the row stays (admins' records and course edits keep pointing at it),
// but the account can't sign in, refresh or load /me again.
export const softDeleteUser = async (id: User["id"]) => {
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { isDeleted: true } }),
    prisma.session.deleteMany({ where: { userId: id } }),
  ]);
};

export const createSession = async (
  id: string,
  userId: User["id"],
  refreshTokenHash: string,
) => {
  await prisma.session.create({
    data: {
      id,
      userId,
      refreshTokenHash,
      expiresAt: new Date(Date.now() + authConfig.refreshTokenTtlMs),
    },
  });
};

export const getSessionById = async (id: string) => {
  return prisma.session.findUnique({
    where: { id },
  });
};

export const deleteSession = async (id: string) => {
  // deleteMany doesn't throw when the session is already gone (e.g. a double logout).
  await prisma.session.deleteMany({
    where: { id },
  });
};

// Only swaps the hash if it is still the one the caller checked, so two refreshes racing
// with the same token can't both succeed. Returns false when the other one won.
export const updateToken = async (
  id: string,
  oldRefreshTokenHash: string,
  newRefreshTokenHash: string,
): Promise<boolean> => {
  const { count } = await prisma.session.updateMany({
    where: { id, refreshTokenHash: oldRefreshTokenHash },
    data: {
      refreshTokenHash: newRefreshTokenHash,
      lastUsedAt: new Date(),
      expiresAt: new Date(Date.now() + authConfig.refreshTokenTtlMs),
    },
  });
  return count === 1;
};

export const getUserById = async (id: string): Promise<PublicUser | null> => {
  return prisma.user.findUnique({
    where: { id, isDeleted: false },
    select: publicUserSelect,
  });
};

// ── Pending registrations (sign-ups waiting for email verification) ──────────

export interface PendingRegistrationInput {
  email: string;
  name: string;
  passwordHash: string;
  tokenHash: string;
  expiresAt: Date;
}

export const getPendingRegistrationByEmail = async (email: string) => {
  return prisma.pendingRegistration.findUnique({ where: { email } });
};

export const getPendingRegistrationByTokenHash = async (tokenHash: string) => {
  return prisma.pendingRegistration.findUnique({ where: { tokenHash } });
};

// Saves the sign-up, replacing an earlier one for the same email (and its link).
export const upsertPendingRegistration = async (data: PendingRegistrationInput) => {
  const sentAt = new Date();
  await prisma.pendingRegistration.upsert({
    where: { email: data.email },
    create: { ...data, sentAt },
    update: { ...data, sentAt },
  });
};

// Gives an existing sign-up a new link (the old one stops working).
export const updatePendingToken = async (
  id: string,
  tokenHash: string,
  expiresAt: Date,
) => {
  await prisma.pendingRegistration.update({
    where: { id },
    data: { tokenHash, expiresAt, sentAt: new Date() },
  });
};

// Expired sign-ups are never finished; clearing them keeps the table small.
export const deleteExpiredPendingRegistrations = async () => {
  await prisma.pendingRegistration.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
};

/**
 * Turns a verified sign-up into an account, in one transaction: the pending row is
 * deleted (matched on its token, so a link can only be used once, even by two clicks
 * at the same moment) and the user is created already verified.
 * Returns null when the link was already used.
 */
export const completeRegistration = async (
  pendingId: string,
  tokenHash: string,
): Promise<PublicUser | null> => {
  return prisma.$transaction(async (tx) => {
    const pending = await tx.pendingRegistration.findUnique({ where: { id: pendingId } });
    if (!pending || pending.tokenHash !== tokenHash) return null;

    const { count } = await tx.pendingRegistration.deleteMany({
      where: { id: pendingId, tokenHash },
    });
    if (count === 0) return null;

    return tx.user.create({
      data: {
        email: pending.email,
        name: pending.name,
        passwordHash: pending.passwordHash,
        role: UserRole.STUDENT,
        emailVerified: true,
      },
      select: publicUserSelect,
    });
  });
};
