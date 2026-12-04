import AppErr from "../../libs/appErr.js";
import authRepo from "../../repositories/index.js";
import type { LoginInput } from "../../schemas/auth.schema.js";
import type { PublicUser } from "../../types/auth.dto.js";
import { compareHash, createHash } from "../../utils/hash.js";
import { startSession } from "./session.js";

const dummyHash = createHash("dummy-password-for-unknown-emails");

const notVerified = () =>
  new AppErr("Verify your email to finish creating your account", 403);

export const login = async (
  acc: LoginInput,
): Promise<{ user: PublicUser; accessToken: string; refreshToken: string }> => {
  const user = await authRepo.getUserByEmail(acc.email);

  // No account yet, but a sign-up is waiting for verification: with the right password,
  // say so (the frontend offers to resend the email) instead of "invalid password".
  if (!user) {
    const pending = await authRepo.getPendingRegistrationByEmail(acc.email);
    if (pending && pending.expiresAt > new Date() && (await compareHash(acc.password, pending.passwordHash)))
      throw notVerified();
  }

  const passwordMatch = await compareHash(
    acc.password,
    user?.passwordHash ?? (await dummyHash),
  );
  // A deleted account gets the same answer as a wrong password.
  if (!user || !passwordMatch || user.isDeleted)
    throw new AppErr("Invalid email or password", 401);
  if (!user.emailVerified) throw notVerified();

  const { passwordHash: _, isDeleted: __, ...publicUser } = user;
  const tokens = await startSession(publicUser);
  return { user: publicUser, ...tokens };
};
