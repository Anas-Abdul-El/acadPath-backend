import { createTransport } from "nodemailer";
import { mailConfig } from "../config/mail.js";
import logger from "../config/logger.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// One SMTP connection setup shared by every email. null when SMTP isn't configured
// (development only; config/mail.ts requires it in production).
const transporter = mailConfig.smtp ? createTransport(mailConfig.smtp) : null;

/**
 * Sends an email from MAIL_FROM. Without SMTP settings (development), the email is
 * written to the log instead, so links can still be opened locally.
 * Throws when the SMTP server rejects the email.
 */
export const sendMail = async (mail: Mail): Promise<void> => {
  if (!transporter) {
    logger.warn("SMTP is not configured; email not sent", {
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
    return;
  }

  await transporter.sendMail({ from: mailConfig.from, ...mail });
};
