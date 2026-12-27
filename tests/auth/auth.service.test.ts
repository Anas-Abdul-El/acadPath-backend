/// <reference types="jest" />
import { createHash as sha256 } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import authRepo from "../../src/repositories/index";
import { sendMail } from "../../src/libs/mailer";
import * as authService from "../../src/services/auth/index";
import { generateToken, getTokenSignature } from "../../src/utils/token";

// The repository and the mailer are the only edges replaced, so these tests run the real
// auth services, hashing and JWTs without a database or an SMTP server.
jest.mock("../../src/repositories/index", () => ({
  __esModule: true,
  default: {
    getUserByEmail: jest.fn(),
    getUserById: jest.fn(),
    getPasswordHash: jest.fn(),
    updatePassword: jest.fn(),
    softDeleteUser: jest.fn(),
    createSession: jest.fn(),
    getSessionById: jest.fn(),
    deleteSession: jest.fn(),
    updateToken: jest.fn(),
    getPendingRegistrationByEmail: jest.fn(),
    getPendingRegistrationByTokenHash: jest.fn(),
    upsertPendingRegistration: jest.fn(),
    updatePendingToken: jest.fn(),
    deleteExpiredPendingRegistrations: jest.fn(),
    completeRegistration: jest.fn(),
  },
}));
jest.mock("../../src/libs/mailer", () => ({ sendMail: jest.fn() }));

const repo = jest.mocked(authRepo);
const mail = jest.mocked(sendMail);

const user = {
  id: "user-1",
  name: "Anas",
  email: "anas@example.com",
  role: "STUDENT" as const,
  emailVerified: true,
};
const password = "correct-horse-battery-1";
let passwordHash: string;

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

const pendingSignUp = (overrides = {}) => ({
  id: "pending-1",
  email: user.email,
  name: user.name,
  passwordHash,
  tokenHash: "stored-hash",
  expiresAt: minutesFromNow(60),
  sentAt: minutesFromNow(-5),
  createdAt: minutesFromNow(-5),
  ...overrides,
});

beforeAll(async () => {
  passwordHash = await bcrypt.hash(password, 4); // low cost keeps the tests fast
});

afterEach(() => {
  jest.resetAllMocks();
});

describe("signIn (sign-up)", () => {
  const input = { name: user.name, email: user.email, password };

  it("saves a hashed pending registration and emails a link, without starting a session", async () => {
    await expect(authService.signIn(input)).resolves.toEqual({ email: user.email });

    const saved = repo.upsertPendingRegistration.mock.calls[0]![0];
    await expect(bcrypt.compare(password, saved.passwordHash)).resolves.toBe(true);

    // The email carries the token; the database only ever sees its hash.
    const token = /verify-email\?token=([\w-]+)/.exec(JSON.stringify(mail.mock.calls[0]![0]))![1]!;
    expect(saved.tokenHash).toBe(sha256("sha256").update(token).digest("hex"));
    expect(saved.tokenHash).not.toBe(token);
    expect(repo.createSession).not.toHaveBeenCalled();
  });

  it("rejects an email that already has an account", async () => {
    repo.getUserByEmail.mockResolvedValue({ ...user, passwordHash, isDeleted: false });

    await expect(authService.signIn(input)).rejects.toMatchObject({ statusCode: 409 });
    expect(repo.upsertPendingRegistration).not.toHaveBeenCalled();
  });

  it("allows only one email per minute", async () => {
    repo.getPendingRegistrationByEmail.mockResolvedValue(pendingSignUp({ sentAt: new Date() }));

    await expect(authService.signIn(input)).rejects.toMatchObject({ statusCode: 429 });
    expect(mail).not.toHaveBeenCalled();
  });
});

describe("verifyEmail", () => {
  it("creates the account and starts a session", async () => {
    repo.getPendingRegistrationByTokenHash.mockResolvedValue(pendingSignUp());
    repo.completeRegistration.mockResolvedValue(user);

    const result = await authService.verifyEmail("token");

    expect(result.user).toEqual(user);
    expect(repo.createSession).toHaveBeenCalledTimes(1);
  });

  it("rejects an expired link", async () => {
    repo.getPendingRegistrationByTokenHash.mockResolvedValue(
      pendingSignUp({ expiresAt: minutesFromNow(-1) }),
    );

    await expect(authService.verifyEmail("token")).rejects.toMatchObject({ statusCode: 400 });
    expect(repo.completeRegistration).not.toHaveBeenCalled();
  });

  it("rejects a link that another request used first", async () => {
    repo.getPendingRegistrationByTokenHash.mockResolvedValue(pendingSignUp());
    repo.completeRegistration.mockResolvedValue(null);

    await expect(authService.verifyEmail("token")).rejects.toMatchObject({ statusCode: 400 });
    expect(repo.createSession).not.toHaveBeenCalled();
  });
});

describe("login", () => {
  const account = () => ({ ...user, passwordHash, isDeleted: false });

  it("returns the public user and stores only a hash of the refresh token", async () => {
    repo.getUserByEmail.mockResolvedValue(account());

    const result = await authService.login({ email: user.email, password });

    expect(result.user).toEqual(user);
    const [sessionId, userId, storedHash] = repo.createSession.mock.calls[0]!;
    expect(userId).toBe(user.id);
    expect(jwt.decode(result.refreshToken)).toMatchObject({ sub: user.id, sid: sessionId });
    await expect(
      bcrypt.compare(getTokenSignature(result.refreshToken), storedHash),
    ).resolves.toBe(true);
  });

  it("gives a wrong password, an unknown email and a deleted account the same answer", async () => {
    const expected = { statusCode: 401, message: "Invalid email or password" };

    repo.getUserByEmail.mockResolvedValue(account());
    await expect(authService.login({ email: user.email, password: "wrong" })).rejects.toMatchObject(expected);

    repo.getUserByEmail.mockResolvedValue(null);
    await expect(authService.login({ email: "nobody@example.com", password })).rejects.toMatchObject(expected);

    repo.getUserByEmail.mockResolvedValue({ ...account(), isDeleted: true });
    await expect(authService.login({ email: user.email, password })).rejects.toMatchObject(expected);

    expect(repo.createSession).not.toHaveBeenCalled();
  });

  it("asks an unverified sign-up to verify only when the password is right", async () => {
    repo.getUserByEmail.mockResolvedValue(null);
    repo.getPendingRegistrationByEmail.mockResolvedValue(pendingSignUp());

    await expect(authService.login({ email: user.email, password })).rejects.toMatchObject({ statusCode: 403 });
    await expect(authService.login({ email: user.email, password: "wrong" })).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});

describe("refresh and logout", () => {
  const sessionId = "session-1";
  const token = generateToken({ sub: user.id, sid: sessionId, jti: "current" }, "refresh");
  const replayedToken = generateToken({ sub: user.id, sid: sessionId, jti: "old" }, "refresh");
  let storedHash: string;

  beforeAll(async () => {
    storedHash = await bcrypt.hash(getTokenSignature(token), 4);
  });

  const session = (overrides = {}) => ({
    id: sessionId,
    userId: user.id,
    refreshTokenHash: storedHash,
    expiresAt: minutesFromNow(60),
    createdAt: minutesFromNow(-60),
    lastUsedAt: minutesFromNow(-60),
    revokedAt: null,
    ...overrides,
  });

  it("rotates the refresh token", async () => {
    repo.getSessionById.mockResolvedValue(session());
    repo.getUserById.mockResolvedValue(user);
    repo.updateToken.mockResolvedValue(true);

    const tokens = await authService.refresh(token);

    expect(tokens.refreshToken).not.toBe(token);
    const [id, oldHash, newHash] = repo.updateToken.mock.calls[0]!;
    expect([id, oldHash]).toEqual([sessionId, storedHash]);
    await expect(bcrypt.compare(getTokenSignature(tokens.refreshToken), newHash)).resolves.toBe(true);
  });

  it("ends the session when an already rotated token is replayed", async () => {
    repo.getSessionById.mockResolvedValue(session());

    await expect(authService.refresh(replayedToken)).rejects.toMatchObject({ statusCode: 401 });
    expect(repo.deleteSession).toHaveBeenCalledWith(sessionId);
    expect(repo.updateToken).not.toHaveBeenCalled();
  });

  it("rejects the loser when two refreshes race with the same token", async () => {
    repo.getSessionById.mockResolvedValue(session());
    repo.getUserById.mockResolvedValue(user);
    repo.updateToken.mockResolvedValue(false);

    await expect(authService.refresh(token)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects and deletes an expired session", async () => {
    repo.getSessionById.mockResolvedValue(session({ expiresAt: minutesFromNow(-1) }));

    await expect(authService.refresh(token)).rejects.toMatchObject({ statusCode: 401 });
    expect(repo.deleteSession).toHaveBeenCalledWith(sessionId);
  });

  it("rejects an access token used as a refresh token", async () => {
    const accessToken = generateToken({ sub: user.id, sid: sessionId }, "access");

    await expect(authService.refresh(accessToken)).rejects.toMatchObject({ statusCode: 401 });
    expect(repo.getSessionById).not.toHaveBeenCalled();
  });

  it("logs out by deleting the session, and only with its current token", async () => {
    repo.getSessionById.mockResolvedValue(session());

    await authService.logout(replayedToken);
    expect(repo.deleteSession).not.toHaveBeenCalled();

    await authService.logout(token);
    expect(repo.deleteSession).toHaveBeenCalledWith(sessionId);
  });

  it("ignores an invalid token on logout", async () => {
    await expect(authService.logout("not-a-jwt")).resolves.toBeUndefined();
    expect(repo.getSessionById).not.toHaveBeenCalled();
  });
});

describe("changePassword and deleteAccount", () => {
  it("saves the new hash and starts a fresh session", async () => {
    repo.getPasswordHash.mockResolvedValue(passwordHash);
    repo.getUserById.mockResolvedValue(user);

    await authService.changePassword(user.id, { currentPassword: password, newPassword: "a-new-password-2" });

    const newHash = repo.updatePassword.mock.calls[0]![1];
    await expect(bcrypt.compare("a-new-password-2", newHash)).resolves.toBe(true);
    expect(repo.createSession).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the current password is wrong", async () => {
    repo.getPasswordHash.mockResolvedValue(passwordHash);

    await expect(
      authService.changePassword(user.id, { currentPassword: "wrong", newPassword: "a-new-password-2" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(authService.deleteAccount(user.id, { password: "wrong" })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(repo.updatePassword).not.toHaveBeenCalled();
    expect(repo.softDeleteUser).not.toHaveBeenCalled();
  });
});
