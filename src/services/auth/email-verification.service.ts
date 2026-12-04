import { createHash, randomBytes } from "node:crypto";
import { mailConfig } from "../../config/mail.js";
import AppErr from "../../libs/appErr.js";
import { sendMail } from "../../libs/mailer.js";
import authRepo from "../../repositories/index.js";
import type { PublicUser } from "../../types/auth.dto.js";
import { startSession } from "./session.js";

// How long a verification link works, and how long to wait before sending another one.
export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RESEND_COOLDOWN_MS = 60 * 1000; // 1 minute

/**
 * The token is 32 random bytes, so it can't be guessed. The database only keeps its
 * SHA-256 hash. Unlike passwords, a fast hash is fine here: there is nothing to
 * brute-force in 256 random bits, and a plain hash can be looked up with an index
 * (bcrypt salts every hash, so it couldn't be).
 */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new random token (base64url, safe in a URL) and the hash to store for it. */
export const newVerificationToken = () => {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + VERIFICATION_TTL_MS),
  };
};

/** Throws 429 if a verification email went out to this sign-up less than a minute ago. */
export const assertResendAllowed = (sentAt: Date) => {
  if (Date.now() - sentAt.getTime() < RESEND_COOLDOWN_MS)
    throw new AppErr("Please wait a minute before requesting another email", 429);
};

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const buildEmail = (name: string, link: string) => {
  const safeName = escapeHtml(name);
  return {
    subject: "Verify your email to finish creating your AcadPath account",
    text: [
      `Hi ${name},`,
      "",
      "Open this link to verify your email and create your AcadPath account:",
      link,
      "",
      "The link expires in 24 hours. If you didn't sign up for AcadPath, you can ignore this email; no account will be created.",
    ].join("\n"),
    html: `
      <div style="font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #1f2937; max-width: 480px;">
        <p>Hi ${safeName},</p>
        <p>Verify your email address to finish creating your AcadPath account.</p>
        <p style="margin: 28px 0;">
          <a href="${link}" style="background: #1d4ed8; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
            Verify email and create account
          </a>
        </p>
        <p style="font-size: 13px; color: #6b7280;">
          Or paste this link into your browser:<br />
          <a href="${link}" style="color: #1d4ed8; word-break: break-all;">${link}</a>
        </p>
        <p style="font-size: 13px; color: #6b7280;">
          The link expires in 24 hours. If you didn't sign up for AcadPath, you can ignore this email; no account will be created.
        </p>
      </div>`,
  };
};

/**
 * Emails the verification link. Throws a 502 when the mail server rejects it, so the
 * student knows to try again instead of waiting for an email that isn't coming.
 */
export const sendVerificationEmail = async (to: { email: string; name: string }, token: string) => {
  const link = `${mailConfig.appUrl}/verify-email?token=${token}`;
  try {
    await sendMail({ to: to.email, ...buildEmail(to.name, link) });
  } catch (error) {
    throw new AppErr("Could not send the verification email, try again later", 502, {
      cause: error,
    });
  }
};

/** Sends a new link for a sign-up that hasn't been verified yet, at most once a minute. */
export const resendVerificationEmail = async (email: string): Promise<void> => {
  const pending = await authRepo.getPendingRegistrationByEmail(email);
  if (!pending || pending.expiresAt < new Date())
    throw new AppErr("No sign-up is waiting for verification with this email. Please sign up again.", 404);
  assertResendAllowed(pending.sentAt);

  const { token, tokenHash, expiresAt } = newVerificationToken();
  await authRepo.updatePendingToken(pending.id, tokenHash, expiresAt);
  await sendVerificationEmail(pending, token);
};

/**
 * Finishes a sign-up from the link in the email: creates the account (already
 * verified) and signs the student in on this device. Each link works once.
 */
export const verifyEmail = async (
  token: string,
): Promise<{ user: PublicUser; accessToken: string; refreshToken: string }> => {
  const invalidLink = new AppErr("This verification link is invalid or has expired", 400);

  const tokenHash = hashToken(token);
  const pending = await authRepo.getPendingRegistrationByTokenHash(tokenHash);
  if (!pending || pending.expiresAt < new Date()) throw invalidLink;

  const user = await authRepo.completeRegistration(pending.id, tokenHash);
  if (!user) throw invalidLink;

  const tokens = await startSession(user);
  return { user, ...tokens };
};
