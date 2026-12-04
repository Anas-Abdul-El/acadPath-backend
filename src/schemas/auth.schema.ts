import z from "zod";

const email = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Invalid Email" }));

/**
 * The rules for a new password (sign-up and password change): 8+ characters with a
 * number, at most 72 bytes (bcrypt ignores anything past that).
 */
const newPassword = z
  .string({ error: "Password is required" })
  .regex(/^(?=.*\d).{8,}$/, {
    error: "Password must be at least 8 characters and contain a number",
  })
  .refine((password) => Buffer.byteLength(password, "utf8") <= 72, {
    error: "Password is too long",
  });

/** The current password, when confirming a sensitive action: only presence is checked. */
const currentPassword = z
  .string({ error: "Password is required" })
  .min(1, { error: "Password is required" });

/**
 * loginSchema validates the login request body. Only presence is checked, so a
 * wrong password is always a 401; the strength rules belong to sign-up.
 */
export const loginSchema = z.object({
  email,
  password: z
    .string({ error: "Password is required" })
    .min(1, { error: "Password is required" }),
});
/** LoginInput is the validated login body: { email, password }. */
export type LoginInput = z.infer<typeof loginSchema>;

/**
 * signinSchema validates the sign-up request body.
 * Email is trimmed and lowercased like loginSchema. Password: 8+ characters with a
 * number, at most 72 bytes (bcrypt ignores anything past that). Name is trimmed, non-empty.
 * There is no role: every account created here is a student, and a role sent by the
 * client is dropped. Admins are promoted with scripts/make-admin.mts.
 */
export const signinSchema = z.object({
  email,
  password: newPassword,
  name: z
    .string({ error: "Name is required" })
    .trim()
    .min(1, { error: "Name is required" }),
});

/** SigninInput is the validated sign-up body: { email, password, name }. */
export type SigninInput = z.infer<typeof signinSchema>;

/**
 * refreshTokenSchema validates the cookies sent to the refresh route (parse req.cookies, not the body).
 * It only checks the token is shaped like a JWT; verifyToken still has to check its signature and expiry.
 */
export const refreshTokenSchema = z.object({
  refreshToken: z.jwt({
    error: "Invalid or missing refresh token",
  }),
});

/** RefreshTokenInput is the validated refresh cookie: { refreshToken }. */
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

/**
 * verifyEmailSchema validates the body of POST /auth/verify-email: the token from the
 * link in the verification email (32 random bytes, base64url, so 43 characters).
 */
export const verifyEmailSchema = z.object({
  token: z
    .string({ error: "Token is required" })
    .regex(/^[A-Za-z0-9_-]{43}$/, { error: "Invalid verification token" }),
});

/** VerifyEmailInput is the validated verify-email body: { token }. */
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/** changePasswordSchema validates POST /auth/password. */
export const changePasswordSchema = z
  .object({ currentPassword, newPassword })
  .refine((body) => body.currentPassword !== body.newPassword, {
    error: "New password must be different from the current one",
    path: ["newPassword"],
  });

/** ChangePasswordInput is the validated body: { currentPassword, newPassword }. */
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** deleteAccountSchema validates DELETE /auth/account: the password confirms it's really them. */
export const deleteAccountSchema = z.object({ password: currentPassword });

/** DeleteAccountInput is the validated body: { password }. */
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

/** resendVerificationSchema validates POST /auth/verify-email/resend: the sign-up's email. */
export const resendVerificationSchema = z.object({ email });

/** ResendVerificationInput is the validated body: { email }. */
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
