import { z } from "zod";
import { allowedOrigins } from "./cors.js";

const isProduction = process.env.NODE_ENV === "production";

// Settings for outgoing email (verification links). Validated once at startup.
// Brevo's HTTPS API is used when BREVO_API_KEY is set, otherwise SMTP. Render's free plan
// blocks the SMTP ports, so production there needs Brevo.
// Production refuses to start without one of them; in development both are optional, and
// emails are logged instead of sent (see libs/mailer.ts).
const mailEnv = z
  .object({
    BREVO_API_KEY: z.string().trim().min(1).optional(),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(1).optional(),
    // Where the frontend lives, for the links inside emails. Defaults to the first CORS origin.
    APP_URL: z.url().optional(),
  })
  .refine(
    (env) =>
      !isProduction ||
      (env.MAIL_FROM && (env.BREVO_API_KEY || (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS))),
    "MAIL_FROM and either BREVO_API_KEY or SMTP_HOST, SMTP_USER and SMTP_PASS are required in production",
  )
  .refine((env) => !env.BREVO_API_KEY || env.MAIL_FROM, "BREVO_API_KEY needs MAIL_FROM too")
  // Empty strings in .env (e.g. `SMTP_HOST=`) mean "not set".
  .parse(
    Object.fromEntries(
      Object.entries(process.env).filter(([, value]) => value !== ""),
    ),
  );

/** Splits "AcadPath <no-reply@acadpath.app>" (or a bare address) into the parts Brevo wants. */
const parseSender = (from: string) => {
  const match = from.match(/^(.*)<([^<>]+)>\s*$/);
  const name = match?.[1]?.trim().replace(/^"(.*)"$/, "$1");
  const email = z
    .email({ error: 'MAIL_FROM must look like "AcadPath <no-reply@example.com>"' })
    .parse((match?.[2] ?? from).trim());
  return { email, ...(name && { name }) };
};

const smtpConfigured = Boolean(
  mailEnv.SMTP_HOST && mailEnv.SMTP_USER && mailEnv.SMTP_PASS && mailEnv.MAIL_FROM,
);

export const mailConfig = {
  brevo:
    mailEnv.BREVO_API_KEY && mailEnv.MAIL_FROM
      ? { apiKey: mailEnv.BREVO_API_KEY, sender: parseSender(mailEnv.MAIL_FROM) }
      : null,
  smtp: smtpConfigured
    ? {
        host: mailEnv.SMTP_HOST as string,
        port: mailEnv.SMTP_PORT,
        // Port 465 speaks TLS from the start; 587 upgrades with STARTTLS.
        secure: mailEnv.SMTP_PORT === 465,
        auth: { user: mailEnv.SMTP_USER as string, pass: mailEnv.SMTP_PASS as string },
      }
    : null,
  // Give up before the frontend's 20 s request timeout, so the student sees a real error.
  timeoutMs: 10_000,
  from: mailEnv.MAIL_FROM ?? "AcadPath <no-reply@localhost>",
  appUrl: (mailEnv.APP_URL ?? allowedOrigins[0] ?? "http://localhost:5173").replace(/\/+$/, ""),
} as const;
