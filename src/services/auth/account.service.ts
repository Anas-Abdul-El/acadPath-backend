import AppErr from "../../libs/appErr.js";
import authRepo from "../../repositories/index.js";
import type {
  ChangePasswordInput,
  DeleteAccountInput,
} from "../../schemas/auth.schema.js";
import { compareHash, createHash } from "../../utils/hash.js";
import { startSession } from "./session.js";

/** Throws 401 unless `password` is the user's current password. */
const confirmPassword = async (userId: string, password: string) => {
  const passwordHash = await authRepo.getPasswordHash(userId);
  if (!passwordHash) throw new AppErr("User not found", 401);
  // 400, not 401: the session is fine, so the frontend shouldn't try to refresh it.
  if (!(await compareHash(password, passwordHash)))
    throw new AppErr("Current password is incorrect", 400);
};

/**
 * Changes the password after checking the current one. Every session ends (other
 * devices are signed out), then a new one starts for this device, so the caller
 * gets fresh tokens and stays signed in.
 */
export const changePassword = async (
  userId: string,
  { currentPassword, newPassword }: ChangePasswordInput,
) => {
  await confirmPassword(userId, currentPassword);

  await authRepo.updatePassword(userId, await createHash(newPassword));

  const user = await authRepo.getUserById(userId);
  if (!user) throw new AppErr("User not found", 401);
  return startSession(user);
};

/** Soft-deletes the account after checking the password, and ends all its sessions. */
export const deleteAccount = async (
  userId: string,
  { password }: DeleteAccountInput,
) => {
  await confirmPassword(userId, password);
  await authRepo.softDeleteUser(userId);
};
