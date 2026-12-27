import axios from "axios";
import { createTransport } from "nodemailer";
import { mailConfig } from "../config/mail.js";
import logger from "../config/logger.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

// One SMTP connection setup shared by every email. null when SMTP isn't configured.
const transporter = mailConfig.smtp
  ? createTransport({
      ...mailConfig.smtp,
      connectionTimeout: mailConfig.timeoutMs,
      greetingTimeout: mailConfig.timeoutMs,
      socketTimeout: mailConfig.timeoutMs,
    })
  : null;

// Brevo explains failures in the body, e.g. { code: "unauthorized", message: "Key not found" }.
// The axios error isn't kept as the cause: it holds the request, including the API key.
const brevoError = (error: unknown): Error => {
  if (!axios.isAxiosError(error)) return new Error("Brevo request failed");
  if (!error.response) return new Error(`Could not reach Brevo: ${error.message}`);

  const { status, data } = error.response as { status: number; data?: { code?: unknown; message?: unknown } };
  const reason = [data?.code, data?.message].filter((part) => typeof part === "string").join(": ");
  return new Error(`Brevo rejected the email (${status})${reason && ` ${reason}`}`);
};

const sendWithBrevo = async (
  { apiKey, sender }: NonNullable<typeof mailConfig.brevo>,
  mail: Mail,
): Promise<void> => {
  try {
    await axios.post(
      BREVO_URL,
      {
        sender,
        to: [{ email: mail.to }],
        subject: mail.subject,
        textContent: mail.text,
        htmlContent: mail.html,
      },
      { headers: { "api-key": apiKey }, timeout: mailConfig.timeoutMs },
    );
  } catch (error) {
    throw brevoError(error);
  }
};

/**
 * Sends an email from MAIL_FROM, through Brevo's HTTPS API when BREVO_API_KEY is set and
 * SMTP otherwise. With neither (development), the email is written to the log instead, so
 * links can still be opened locally.
 * Throws when the email isn't accepted.
 */
export const sendMail = async (mail: Mail): Promise<void> => {
  if (mailConfig.brevo) return sendWithBrevo(mailConfig.brevo, mail);

  if (!transporter) {
    logger.warn("Email is not configured; email not sent", {
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
    return;
  }

  await transporter.sendMail({ from: mailConfig.from, ...mail });
};
