import request from "supertest";
import app from "../../src/index.js";
import { sendMail as realSendMail } from "../../src/libs/mailer.js";
import { fakeDb as db } from "../helpers/fake-auth-repo.js";

jest.mock("../../src/libs/prisma", () => ({ prisma: {} }));
jest.mock("../../src/libs/mailer", () => ({ sendMail: jest.fn() }));
jest.mock("../../src/repositories/index", () => ({
  __esModule: true,
  default: jest.requireActual("../helpers/fake-auth-repo").fakeDb.repo,
}));

const sendMail = jest.mocked(realSendMail);

const student = { name: "Maya Chen", email: "maya@example.edu", password: "password1" };

const post = (path: string, body?: object) => request(app).post(`/api/auth${path}`).send(body);

const signUp = () => post("/signin", student).expect(202);

/** The token inside the link of the last email sent. */
const emailedToken = () => {
  const token = sendMail.mock.lastCall?.[0].text.match(/verify-email\?token=([\w-]+)/)?.[1];
  if (!token) throw new Error("No verification email was sent");
  return token;
};

/** The "refreshToken=…" pair from a response's Set-Cookie header. */
const refreshCookie = (res: request.Response) => {
  const cookies = res.get("Set-Cookie") ?? [];
  const cookie = cookies.find((c) => c.startsWith("refreshToken="))?.split(";")[0];
  if (!cookie) throw new Error("No refresh cookie was set");
  return cookie;
};

const createAccount = async () => {
  await signUp();
  const res = await post("/verify-email", { token: emailedToken() }).expect(201);
  return { accessToken: res.body.data.accessToken as string, cookie: refreshCookie(res) };
};

const refresh = (cookie: string) => post("/refresh").set("Cookie", cookie);

beforeEach(() => {
  db.clear();
  sendMail.mockReset();
  sendMail.mockResolvedValue();
});

describe("sign-up", () => {
  it("creates the account only once the emailed link is opened", async () => {
    await signUp();
    expect(db.users.size).toBe(0);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: student.email }));

    const res = await post("/verify-email", { token: emailedToken() }).expect(201);

    expect(res.body.data.user).toMatchObject({ email: student.email, role: "STUDENT", emailVerified: true });
    expect(res.body.data.user).not.toHaveProperty("passwordHash");
    expect(res.get("Set-Cookie")?.[0]).toMatch(/HttpOnly.*SameSite=Strict/);
  });

  it("never stores the password or the link's token in plain text", async () => {
    await signUp();
    const stored = JSON.stringify([...db.pending.values()]);
    expect(stored).not.toContain(student.password);
    expect(stored).not.toContain(emailedToken());
  });

  it("accepts a link only once", async () => {
    await signUp();
    const token = emailedToken();
    await post("/verify-email", { token }).expect(201);
    await post("/verify-email", { token }).expect(400);
    expect(db.users.size).toBe(1);
  });

  it("rejects an expired link", async () => {
    await signUp();
    for (const row of db.pending.values()) row.expiresAt = new Date(Date.now() - 1);
    await post("/verify-email", { token: emailedToken() }).expect(400);
    expect(db.users.size).toBe(0);
  });

  it("answers 409 for an email that already has an account", async () => {
    await createAccount();
    await post("/signin", student).expect(409);
  });

  it("limits verification emails to one a minute", async () => {
    await signUp();
    await post("/verify-email/resend", { email: student.email }).expect(429);

    const oldToken = emailedToken();
    for (const row of db.pending.values()) row.sentAt = new Date(Date.now() - 61_000);
    await post("/verify-email/resend", { email: student.email }).expect(204);
    await post("/verify-email", { token: oldToken }).expect(400);
    await post("/verify-email", { token: emailedToken() }).expect(201);
  });

  it("answers 502 when the email can't be sent", async () => {
    sendMail.mockRejectedValueOnce(new Error("smtp-host refused"));
    const res = await post("/signin", student).expect(502);
    expect(JSON.stringify(res.body)).not.toContain("smtp-host");
  });

  it("lists every invalid field", async () => {
    const res = await post("/signin", { email: "nope", password: "short", name: " " }).expect(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      "email",
      "name",
      "password",
    ]);
  });
});

describe("login", () => {
  it("signs in with the right password, whatever the email's case", async () => {
    await createAccount();
    const res = await post("/login", { email: "MAYA@example.edu", password: student.password }).expect(200);
    expect(res.body.data.user.email).toBe(student.email);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    await createAccount();
    const wrong = await post("/login", { ...student, password: "password2" }).expect(401);
    const unknown = await post("/login", { ...student, email: "nobody@example.edu" }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("answers 403 for an unverified sign-up only when the password is right", async () => {
    await signUp();
    await post("/login", student).expect(403);
    await post("/login", { ...student, password: "password2" }).expect(401);
  });
});

describe("sessions", () => {
  it("rotates the refresh token, and ends the session when an old one is replayed", async () => {
    const { cookie: first } = await createAccount();
    const second = refreshCookie(await refresh(first).expect(200));
    expect(second).not.toBe(first);

    await refresh(first).expect(401);
    await refresh(second).expect(401);
    expect(db.sessions.size).toBe(0);
  });

  it("rejects a missing cookie and an expired session", async () => {
    await post("/refresh").expect(401);
    const { cookie } = await createAccount();
    for (const session of db.sessions.values()) session.expiresAt = new Date(Date.now() - 1);
    await refresh(cookie).expect(401);
  });

  it("ends the session on logout, and always answers 204", async () => {
    const { cookie } = await createAccount();
    await post("/logout").set("Cookie", cookie).expect(204);
    await refresh(cookie).expect(401);
    await post("/logout").expect(204);
  });
});

describe("account", () => {
  it("changes the password and signs out the other devices", async () => {
    const { accessToken, cookie: otherDevice } = await createAccount();
    const change = (currentPassword: string) =>
      post("/password", { currentPassword, newPassword: "new-password2" }).auth(accessToken, { type: "bearer" });

    await change("wrong-password1").expect(400);
    const thisDevice = refreshCookie(await change(student.password).expect(200));

    await refresh(otherDevice).expect(401);
    await refresh(thisDevice).expect(200);
    await post("/login", student).expect(401);
    await post("/login", { ...student, password: "new-password2" }).expect(200);
  });

  it("deletes the account only with the right password", async () => {
    const { accessToken, cookie } = await createAccount();
    const remove = (password: string) =>
      request(app).delete("/api/auth/account").auth(accessToken, { type: "bearer" }).send({ password });

    await remove("wrong-password1").expect(400);
    await remove(student.password).expect(204);

    await refresh(cookie).expect(401);
    await post("/login", student).expect(401);
  });
});
