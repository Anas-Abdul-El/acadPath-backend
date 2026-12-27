import request from "supertest";
import app from "../../src/index.js";
import { prisma as realPrisma } from "../../src/libs/prisma.js";
import { generateToken } from "../../src/utils/token.js";

const PLAN_COURSE_ID = "5f0c3a52-6c52-4f3e-9f3f-0d8a5a1f7c11";

jest.mock("../../src/libs/prisma", () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    studyPlanCourse: { findFirst: jest.fn(), update: jest.fn() },
  },
}));

type OwnedWhere = { id: string; semester?: { studyPlan?: { student?: { userId?: string } } } };
type UpdateArgs = { where: { id: string }; data: { status: string } };

// The mocked client, typed with only what these tests use.
const prisma = realPrisma as unknown as {
  user: { findUnique: jest.Mock<Promise<unknown>> };
  studyPlanCourse: {
    findFirst: jest.Mock<Promise<unknown>, [{ where: OwnedWhere }]>;
    update: jest.Mock<Promise<unknown>, [UpdateArgs]>;
  };
};

const as = (id: string, role: "STUDENT" | "ADMIN" = "STUDENT") =>
  `Bearer ${generateToken({ sub: id, role }, "access")}`;

beforeEach(() => {
  jest.resetAllMocks();

  // One planned course, owned by user "maya". findFirst applies the same ownership filter the
  // real query sends to Postgres, so dropping that filter from the query fails the test.
  prisma.studyPlanCourse.findFirst.mockImplementation(async ({ where }) => {
    const userId = where.semester?.studyPlan?.student?.userId;
    const isOwner = userId === undefined || userId === "maya";
    return where.id === PLAN_COURSE_ID && isOwner ? { id: where.id } : null;
  });
  prisma.studyPlanCourse.update.mockImplementation(async ({ where, data }) => ({
    id: where.id,
    status: data.status,
    course: { id: "c1", code: "CS101", name: "Intro", credits: 3, requisites: [] },
  }));
});

describe("authentication", () => {
  it.each([
    ["get", "/api/me"],
    ["get", "/api/me/academic-records"],
    ["get", "/api/me/study-plan"],
    ["post", "/api/me/what-if"],
    ["post", "/api/me/documents"],
    ["post", "/api/quizzes"],
    ["get", "/api/admin/students"],
  ] as const)("%s %s needs an access token", async (method, path) => {
    const res = await request(app)[method](path).expect(401);
    expect(res.body).toEqual({ error: { message: "Missing or malformed access token" } });
  });

  it("rejects a refresh token used as an access token", async () => {
    const token = generateToken({ sub: "maya", role: "ADMIN" }, "refresh");
    await request(app).get("/api/me").set("Authorization", `Bearer ${token}`).expect(401);
  });
});

describe("roles", () => {
  it.each([
    ["get", "/api/admin/stats"],
    ["get", "/api/admin/students"],
    ["post", "/api/admin/courses"],
    ["delete", "/api/admin/universities/5f0c3a52-6c52-4f3e-9f3f-0d8a5a1f7c11"],
  ] as const)("students can't %s %s", async (method, path) => {
    await request(app)[method](path).set("Authorization", as("maya")).expect(403);
  });

  it("admins can't use the student routes", async () => {
    await request(app).get("/api/me/study-plan").set("Authorization", as("root", "ADMIN")).expect(403);
  });
});

describe("PATCH /api/me/study-plan/courses/:id", () => {
  const skip = (userId: string, body: object = { status: "SKIPPED" }, id = PLAN_COURSE_ID) =>
    request(app).patch(`/api/me/study-plan/courses/${id}`).set("Authorization", as(userId)).send(body);

  it("lets the owner skip a planned course", async () => {
    const res = await skip("maya").expect(200);
    expect(res.body.data).toMatchObject({ id: PLAN_COURSE_ID, status: "SKIPPED" });
  });

  it("hides another student's planned course and leaves it unchanged", async () => {
    await skip("omar").expect(404);
    expect(prisma.studyPlanCourse.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown status and a malformed id", async () => {
    await skip("maya", { status: "COMPLETED" }).expect(400);
    await skip("maya", undefined, "not-a-uuid").expect(400);
    expect(prisma.studyPlanCourse.update).not.toHaveBeenCalled();
  });
});

describe("error responses", () => {
  it("never leaks internal errors", async () => {
    prisma.user.findUnique.mockRejectedValueOnce(new Error("connect ECONNREFUSED db.internal"));
    const res = await request(app).get("/api/me").set("Authorization", as("maya")).expect(500);
    expect(res.body).toEqual({ error: { message: "Internal server error" } });
  });

  it("signs out a deleted account", async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await request(app).get("/api/me").set("Authorization", as("maya")).expect(401);
  });

  it("answers 404 for unknown routes and 400 for malformed JSON", async () => {
    await request(app).get("/api/nope").expect(404, { error: { message: "Route not found" } });
    await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{")
      .expect(400);
  });

  it("answers 415 for an upload whose bytes aren't a PDF or image", async () => {
    await request(app)
      .post("/api/me/documents")
      .set("Authorization", as("maya"))
      .attach("files", Buffer.from("<html>"), { filename: "t.pdf", contentType: "application/pdf" })
      .expect(415);
  });
});

describe("health and CORS", () => {
  it("answers the health check", async () => {
    await request(app).get("/api/health").expect(200, { data: { status: "ok" } });
  });

  it("only allows the configured origin", async () => {
    const from = (origin: string) => request(app).get("/api/nope").set("Origin", origin);
    expect((await from("http://localhost:5173")).headers["access-control-allow-origin"]).toBe(
      "http://localhost:5173",
    );
    expect((await from("https://evil.example")).headers["access-control-allow-origin"]).toBeUndefined();
  });
});
