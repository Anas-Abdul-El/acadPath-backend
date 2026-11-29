import nodemailer, { type Transporter } from "nodemailer";
import { z } from "zod";

// SMTP is optional: without it the server still starts, and sending an email returns 503.
const mailEnv = z
  .object({
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().default(587),
    SMTP_USER: z.string().min(1),
    SMTP_PASS: z.string().min(1),
    // The sending address, e.g. acadpath.app@gmail.com. Gmail requires it to be SMTP_USER.
    MAIL_FROM: z.email(),
  })
  .safeParse(process.env);

let transporter: Transporter | null = null;

export const mailConfig = mailEnv.success ? { from: mailEnv.data.MAIL_FROM } : null;

export const getMailTransporter = (): Transporter | null => {
  if (!mailEnv.success) return null;
  const env = mailEnv.data;
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
  return transporter;
};
