import { authConfig } from "../config/auth.js";
import { UserRole, type User } from "../generated/prisma/client.js";
import { prisma } from "../libs/prisma.js";
import type { SigninInput } from "../schemas/auth.schema.js";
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
    prisma.emailVerificationToken.deleteMany({ where: { userId: id } }),
  ]);
};

export const createAccount = async (
  account: SigninInput,
): Promise<PublicUser> => {
  return prisma.user.create({
    data: {
      email: account.email,
      passwordHash: account.password,
      role: UserRole.STUDENT,
      name: account.name,
    },
    select: publicUserSelect,
  });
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

// Saves the user's verification token, replacing any older one (and its link).
export const upsertVerificationToken = async (
  userId: User["id"],
  tokenHash: string,
  expiresAt: Date,
) => {
  const sentAt = new Date();
  await prisma.emailVerificationToken.upsert({
    where: { userId },
    create: { userId, tokenHash, expiresAt, sentAt },
    update: { tokenHash, expiresAt, sentAt },
  });
};

export const getVerificationTokenByUserId = async (userId: User["id"]) => {
  return prisma.emailVerificationToken.findUnique({ where: { userId } });
};

export const getVerificationTokenByHash = async (tokenHash: string) => {
  return prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
};

// Marks the email verified and uses up the token, together: either both happen or neither.
// The delete is matched on the hash too, so if the user requested a new link meanwhile,
// that newer token is left alone and nothing changes.
export const markEmailVerified = async (
  userId: User["id"],
  tokenHash: string,
): Promise<boolean> => {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.emailVerificationToken.deleteMany({
      where: { userId, tokenHash },
    });
    if (count === 0) return false;
    await tx.user.update({ where: { id: userId }, data: { emailVerified: true } });
    return true;
  });
};
