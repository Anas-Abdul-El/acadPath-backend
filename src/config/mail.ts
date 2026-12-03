import { z } from "zod";
import { allowedOrigins } from "./cors.js";

const isProduction = process.env.NODE_ENV === "production";

// SMTP settings for outgoing email (verification links). Validated once at startup.
// Production refuses to start without them; in development they are optional, and
// emails are logged instead of sent (see libs/mailer.ts).
const mailEnv = z
  .object({
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(1).optional(),
    // Where the frontend lives, for the links inside emails. Defaults to the first CORS origin.
    APP_URL: z.url().optional(),
  })
  .refine(
    (env) => !isProduction || (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM),
    "SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM are required in production",
  )
  // Empty strings in .env (e.g. `SMTP_HOST=`) mean "not set".
  .parse(
    Object.fromEntries(
      Object.entries(process.env).filter(([, value]) => value !== ""),
    ),
  );

const smtpConfigured = Boolean(
  mailEnv.SMTP_HOST && mailEnv.SMTP_USER && mailEnv.SMTP_PASS && mailEnv.MAIL_FROM,
);

export const mailConfig = {
  smtp: smtpConfigured
    ? {
        host: mailEnv.SMTP_HOST as string,
        port: mailEnv.SMTP_PORT,
        // Port 465 speaks TLS from the start; 587 upgrades with STARTTLS.
        secure: mailEnv.SMTP_PORT === 465,
        auth: { user: mailEnv.SMTP_USER as string, pass: mailEnv.SMTP_PASS as string },
      }
    : null,
  from: mailEnv.MAIL_FROM ?? "AcadPath <no-reply@localhost>",
  appUrl: (mailEnv.APP_URL ?? allowedOrigins[0] ?? "http://localhost:5173").replace(/\/+$/, ""),
} as const;
