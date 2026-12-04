import AppErr from "../../libs/appErr.js";
import authRepo from "../../repositories/index.js";
import type { SigninInput } from "../../schemas/auth.schema.js";
import { createHash } from "../../utils/hash.js";
import {
  assertResendAllowed,
  newVerificationToken,
  sendVerificationEmail,
} from "./email-verification.service.js";

/**
 * Starts a sign-up. No account is created here: the details are saved as a pending
 * registration and a verification link is emailed. The account is created when the
 * link is opened (verifyEmail). Signing up again with the same email replaces the
 * pending one, e.g. to fix a typo in the name.
 */
export const signIn = async (acc: SigninInput): Promise<{ email: string }> => {
  const isUserExists = await authRepo.getUserByEmail(acc.email);
  if (isUserExists) throw new AppErr("Email is already registered", 409);

  const existing = await authRepo.getPendingRegistrationByEmail(acc.email);
  if (existing && existing.expiresAt > new Date()) assertResendAllowed(existing.sentAt);

  let passwordHash: string;
  try {
    passwordHash = await createHash(acc.password);
  } catch {
    throw new AppErr("Failed to hash password", 500);
  }

  await authRepo.deleteExpiredPendingRegistrations();

  const { token, tokenHash, expiresAt } = newVerificationToken();
  await authRepo.upsertPendingRegistration({
    email: acc.email,
    name: acc.name,
    passwordHash,
    tokenHash,
    expiresAt,
  });
  await sendVerificationEmail(acc, token);

  return { email: acc.email };
};
