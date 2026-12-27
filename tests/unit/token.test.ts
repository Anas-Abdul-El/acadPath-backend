import jwt from "jsonwebtoken";
import { authConfig } from "../../src/config/auth.js";
import { generateToken, verifyToken } from "../../src/utils/token.js";

const invalid = expect.objectContaining({ statusCode: 401 });

describe("tokens", () => {
  it("round-trips the claims", () => {
    const token = generateToken({ sub: "user-1", role: "STUDENT" }, "access");
    expect(verifyToken(token, "access")).toMatchObject({ sub: "user-1", role: "STUDENT" });
  });

  it("doesn't accept a refresh token as an access token", () => {
    const token = generateToken({ sub: "user-1" }, "refresh");
    expect(() => verifyToken(token, "access")).toThrow(invalid);
  });

  it("rejects expired tokens and other algorithms", () => {
    const { secret } = authConfig.tokens.access;
    const expired = jwt.sign({ sub: "user-1" }, secret, { expiresIn: -1 });
    const otherAlgorithm = jwt.sign({ sub: "user-1" }, secret, { algorithm: "HS512" });
    const unsigned = jwt.sign({ sub: "user-1" }, "", { algorithm: "none" });
    for (const token of [expired, otherAlgorithm, unsigned, "not-a-token"])
      expect(() => verifyToken(token, "access")).toThrow(invalid);
  });
});
