import { createHash, randomBytes } from "node:crypto";
import { mailConfig } from "../../config/mail.js";
import AppErr from "../../libs/appErr.js";
import { sendMail } from "../../libs/mailer.js";
import authRepo from "../../repositories/index.js";
import type { PublicUser } from "../../types/auth.dto.js";

// How long a verification link works, and how long to wait before sending another one.
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RESEND_COOLDOWN_MS = 60 * 1000; // 1 minute

/**
 * The token is 32 random bytes, so it can't be guessed. The database only keeps its
 * SHA-256 hash. Unlike passwords, a fast hash is fine here: there is nothing to
 * brute-force in 256 random bits, and a plain hash can be looked up with an index
 * (bcrypt salts every hash, so it couldn't be).
 */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const buildEmail = (name: string, link: string) => {
  const safeName = escapeHtml(name);
  return {
    subject: "Verify your AcadPath email",
    text: [
      `Hi ${name},`,
      "",
      "Confirm your email address by opening this link:",
      link,
      "",
      "The link expires in 24 hours. If you didn't create an AcadPath account, you can ignore this email.",
    ].join("\n"),
    html: `
      <div style="font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #1f2937; max-width: 480px;">
        <p>Hi ${safeName},</p>
        <p>Confirm your email address to finish setting up your AcadPath account.</p>
        <p style="margin: 28px 0;">
          <a href="${link}" style="background: #1d4ed8; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
            Verify email
          </a>
        </p>
        <p style="font-size: 13px; color: #6b7280;">
          Or paste this link into your browser:<br />
          <a href="${link}" style="color: #1d4ed8; word-break: break-all;">${link}</a>
        </p>
        <p style="font-size: 13px; color: #6b7280;">
          The link expires in 24 hours. If you didn't create an AcadPath account, you can ignore this email.
        </p>
      </div>`,
  };
};

/**
 * Creates a new verification token for the user (the old link stops working) and
 * emails them the link. Throws if the email can't be sent.
 */
export const sendVerificationEmail = async (
  user: Pick<PublicUser, "id" | "name" | "email">,
): Promise<void> => {
  // base64url: safe in a URL without escaping.
  const token = randomBytes(32).toString("base64url");
  await authRepo.upsertVerificationToken(
    user.id,
    hashToken(token),
    new Date(Date.now() + TOKEN_TTL_MS),
  );

  const link = `${mailConfig.appUrl}/verify-email?token=${token}`;
  await sendMail({ to: user.email, ...buildEmail(user.name, link) });
};

/** Sends a fresh link to a signed-in user who hasn't verified yet, at most once a minute. */
export const resendVerificationEmail = async (userId: string): Promise<void> => {
  const user = await authRepo.getUserById(userId);
  if (!user) throw new AppErr("User not found", 401);
  if (user.emailVerified) throw new AppErr("Email is already verified", 409);

  const existing = await authRepo.getVerificationTokenByUserId(userId);
  if (existing && Date.now() - existing.sentAt.getTime() < RESEND_COOLDOWN_MS)
    throw new AppErr("Please wait a minute before requesting another email", 429);

  try {
    await sendVerificationEmail(user);
  } catch (error) {
    throw new AppErr("Could not send the verification email, try again later", 502, {
      cause: error,
    });
  }
};

/**
 * Verifies the email of the user the token belongs to. Works without being signed in,
 * since the link may be opened on another device. The token can only be used once.
 */
export const verifyEmail = async (token: string): Promise<void> => {
  const invalidLink = new AppErr("This verification link is invalid or has expired", 400);

  const tokenHash = hashToken(token);
  const record = await authRepo.getVerificationTokenByHash(tokenHash);
  if (!record || record.expiresAt < new Date()) throw invalidLink;

  const verified = await authRepo.markEmailVerified(record.userId, tokenHash);
  if (!verified) throw invalidLink;
};
