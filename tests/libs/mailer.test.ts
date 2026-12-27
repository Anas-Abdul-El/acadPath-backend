import type { AxiosStatic } from "axios";

const createTransport = jest.fn();
jest.mock("nodemailer", () => ({ createTransport: (...args: unknown[]) => createTransport(...args) }));

const mail = { to: "maya@example.edu", subject: "Verify", text: "Open the link", html: "<p>Open the link</p>" };
const smtp = { SMTP_HOST: "smtp.example.com", SMTP_USER: "user", SMTP_PASS: "pass" };
const brevo = { BREVO_API_KEY: "secret-key", MAIL_FROM: "AcadPath <no-reply@example.com>" };

const originalEnv = { ...process.env };
const smtpSend = jest.fn();

/** Loads the mailer again with these variables: the config is read once, at import time. */
const loadMailer = async (env: Record<string, string>) => {
  Object.assign(process.env, env);
  jest.resetModules();
  const axios = ((await import("axios")) as unknown as { default: AxiosStatic }).default;
  const post = jest.spyOn(axios, "post").mockResolvedValue({ status: 201 });
  const { sendMail } = await import("../../src/libs/mailer");
  return { sendMail, post, axios };
};

beforeEach(() => {
  createTransport.mockReturnValue({ sendMail: smtpSend });
});

afterEach(() => {
  process.env = { ...originalEnv };
  jest.resetAllMocks();
});

describe("sendMail with Brevo", () => {
  it("sends through the HTTPS API, even when SMTP is configured too", async () => {
    const { sendMail, post } = await loadMailer({ ...smtp, ...brevo });
    await sendMail(mail);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      "https://api.brevo.com/v3/smtp/email",
      {
        sender: { name: "AcadPath", email: "no-reply@example.com" },
        to: [{ email: mail.to }],
        subject: mail.subject,
        textContent: mail.text,
        htmlContent: mail.html,
      },
      { headers: { "api-key": "secret-key" }, timeout: 10_000 },
    );
    expect(smtpSend).not.toHaveBeenCalled();
  });

  it("reports Brevo's reason without exposing the API key", async () => {
    const { sendMail, post, axios } = await loadMailer(brevo);
    const error = new axios.AxiosError("Request failed", "ERR_BAD_REQUEST", {
      headers: { "api-key": "secret-key" },
    } as never);
    error.response = { status: 401, data: { code: "unauthorized", message: "Key not found" } } as never;
    post.mockRejectedValue(error);

    const thrown = await sendMail(mail).catch((e: unknown) => e as Error);
    expect(thrown).toMatchObject({ message: "Brevo rejected the email (401) unauthorized: Key not found" });
    expect(JSON.stringify(thrown, Object.getOwnPropertyNames(thrown))).not.toContain("secret-key");
  });

  it("reports a timeout", async () => {
    const { sendMail, post, axios } = await loadMailer(brevo);
    post.mockRejectedValue(new axios.AxiosError("timeout of 10000ms exceeded", "ECONNABORTED"));
    await expect(sendMail(mail)).rejects.toThrow("Could not reach Brevo: timeout of 10000ms exceeded");
  });
});

describe("sendMail without Brevo", () => {
  it("uses SMTP, with a short connection timeout", async () => {
    const { sendMail, post } = await loadMailer({ ...smtp, MAIL_FROM: brevo.MAIL_FROM });
    await sendMail(mail);

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: smtp.SMTP_HOST, connectionTimeout: 10_000 }),
    );
    expect(smtpSend).toHaveBeenCalledWith({ from: brevo.MAIL_FROM, ...mail });
    expect(post).not.toHaveBeenCalled();
  });

  it("only logs the email when nothing is configured", async () => {
    const { sendMail, post } = await loadMailer({});
    await expect(sendMail(mail)).resolves.toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(createTransport).not.toHaveBeenCalled();
  });
});

describe("mail config", () => {
  const load = async (env: Record<string, string>) => {
    Object.assign(process.env, env);
    jest.resetModules();
    return (await import("../../src/config/mail")).mailConfig;
  };
  const production = { NODE_ENV: "production" };

  it("starts in production with Brevo alone or SMTP alone", async () => {
    await expect(load({ ...production, ...brevo })).resolves.toMatchObject({ smtp: null });
    process.env = { ...originalEnv };
    await expect(load({ ...production, ...smtp, MAIL_FROM: brevo.MAIL_FROM })).resolves.toMatchObject({
      brevo: null,
    });
  });

  it("refuses to start in production without a way to send email", async () => {
    await expect(load({ ...production, MAIL_FROM: brevo.MAIL_FROM })).rejects.toThrow("BREVO_API_KEY");
  });

  it.each([
    ["no-reply@example.com", { email: "no-reply@example.com" }],
    ['"Acad Path" <no-reply@example.com>', { name: "Acad Path", email: "no-reply@example.com" }],
  ])("reads the sender from %s", async (MAIL_FROM, sender) => {
    expect((await load({ ...brevo, MAIL_FROM })).brevo?.sender).toEqual(sender);
  });

  it("rejects a sender that isn't an email address", async () => {
    await expect(load({ ...brevo, MAIL_FROM: "AcadPath" })).rejects.toThrow("MAIL_FROM must look like");
  });
});
