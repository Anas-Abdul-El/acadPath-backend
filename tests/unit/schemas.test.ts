import { changePasswordSchema, signinSchema } from "../../src/schemas/auth.schema.js";
import { updateProfileSchema, uploadDocumentFilesSchema } from "../../src/schemas/me.schema.js";

describe("signinSchema", () => {
  const valid = { email: "maya@example.edu", password: "password1", name: "Maya" };

  it("normalizes the email and name, and drops a role sent by the client", () => {
    expect(
      signinSchema.parse({ ...valid, email: "  Maya@Example.EDU ", name: " Maya ", role: "ADMIN" }),
    ).toEqual(valid);
  });

  it.each([
    ["too short", "pass1"],
    ["without a number", "passwordonly"],
    ["over bcrypt's 72 bytes", `1${"é".repeat(36)}`],
  ])("rejects a password %s", (_, password) => {
    expect(signinSchema.safeParse({ ...valid, password }).success).toBe(false);
  });
});

describe("changePasswordSchema", () => {
  it("rejects reusing the current password", () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: "password1",
      newPassword: "password1",
    });
    expect(result.error?.issues[0]?.path).toEqual(["newPassword"]);
  });
});

describe("updateProfileSchema", () => {
  it("rejects an empty body and unknown fields", () => {
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ name: "Maya", role: "ADMIN" }).success).toBe(false);
  });
});

describe("uploadDocumentFilesSchema", () => {
  const file = (buffer: Buffer, size = buffer.length) => ({
    originalname: "transcript.pdf",
    mimetype: "application/pdf",
    size,
    buffer,
  });

  it("detects the type from the bytes", () => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    const result = uploadDocumentFilesSchema.parse([file(Buffer.from("%PDF-1.7")), file(png)]);
    expect(result.map((f) => f.sourceType)).toEqual(["PDF", "IMAGE"]);
  });

  it("rejects a file that only claims to be a PDF", () => {
    expect(uploadDocumentFilesSchema.safeParse([file(Buffer.from("<script>"))]).success).toBe(false);
  });

  it("rejects no files, too many files and files over 25 MB", () => {
    const pdf = file(Buffer.from("%PDF-1.7"));
    expect(uploadDocumentFilesSchema.safeParse([]).success).toBe(false);
    expect(uploadDocumentFilesSchema.safeParse(Array(21).fill(pdf)).success).toBe(false);
    expect(
      uploadDocumentFilesSchema.safeParse([file(pdf.buffer, 25 * 1024 * 1024 + 1)]).success,
    ).toBe(false);
  });
});
