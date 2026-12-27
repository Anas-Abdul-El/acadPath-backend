import type { AcademicRecord } from "../../src/services/shared/student-progress.js";
import { requisiteCodes } from "../../src/services/shared/courses.js";
import { gradeLabel, weightedGpa } from "../../src/services/shared/grades.js";
import { buildStudentProgress } from "../../src/services/shared/student-progress.js";
import { calendarTerm, groupByTerm, nextSemester } from "../../src/services/shared/terms.js";
import { makeCourse } from "../helpers/courses.js";

describe("weightedGpa", () => {
  it("weights grades by credits and rounds to two decimals", () => {
    expect(
      weightedGpa([
        { grade: "A", credits: 3 },
        { grade: "B_PLUS", credits: 4 },
        { grade: "F", credits: 1 },
      ]),
    ).toBe(3.15);
  });

  it("ignores ungraded courses, and is null (not 0) with nothing graded", () => {
    expect(weightedGpa([{ grade: "B", credits: 3 }, { grade: null, credits: 3 }])).toBe(3);
    expect(weightedGpa([{ grade: null, credits: 3 }])).toBeNull();
    expect(weightedGpa([])).toBeNull();
  });

  it("labels grades the way transcripts do", () => {
    expect([gradeLabel("A_MINUS"), gradeLabel("B_PLUS"), gradeLabel("C")]).toEqual(["A-", "B+", "C"]);
  });
});

describe("terms", () => {
  it("skips summer when moving to the next semester", () => {
    expect(nextSemester({ term: "FALL", year: 2025 })).toEqual({ term: "SPRING", year: 2026 });
    expect(nextSemester({ term: "SPRING", year: 2026 })).toEqual({ term: "FALL", year: 2026 });
    expect(nextSemester({ term: "SUMMER", year: 2026 })).toEqual({ term: "FALL", year: 2026 });
  });

  it("maps dates to terms", () => {
    expect(calendarTerm(new Date(2026, 4, 31)).term).toBe("SPRING");
    expect(calendarTerm(new Date(2026, 5, 1)).term).toBe("SUMMER");
    expect(calendarTerm(new Date(2026, 7, 1)).term).toBe("FALL");
  });

  it("groups records by term, oldest first", () => {
    const groups = groupByTerm([
      { term: "FALL", year: 2025, id: 1 },
      { term: "SPRING", year: 2025, id: 2 },
      { term: "FALL", year: 2025, id: 3 },
    ]);
    expect(groups.map((g) => g.records.map((r) => r.id))).toEqual([[2], [1, 3]]);
  });
});

describe("requisiteCodes", () => {
  it("treats a course listed as both kinds as a corequisite only", () => {
    const math = makeCourse("MATH101");
    const lab = makeCourse("LAB101");
    const course = makeCourse("CS201", { prerequisites: [math, lab], corequisites: [lab] });
    expect(requisiteCodes(course, "PREREQUISITE")).toEqual(["MATH101"]);
    expect(requisiteCodes(course, "COREQUISITE")).toEqual(["LAB101"]);
  });
});

describe("buildStudentProgress", () => {
  const record = (
    code: string,
    status: AcademicRecord["status"],
    year: number,
    grade: AcademicRecord["grade"] = null,
  ): AcademicRecord => {
    const { id, name, credits, category } = makeCourse(code);
    return {
      id: `${code}-${year}`,
      status,
      grade,
      expectedGrade: null,
      term: "FALL",
      year,
      course: { id, code, name, credits, category },
    };
  };

  it("counts a failed course as completed once it was passed", () => {
    const progress = buildStudentProgress(
      [record("CS101", "FAILED", 2023, "F"), record("CS101", "COMPLETED", 2024, "B")],
      null,
    );
    expect(progress.isCompleted("CS101")).toBe(true);
    expect(progress.getStudentStatus("CS101")).toMatchObject({
      status: "COMPLETED",
      statusDetail: { grade: "B", year: 2024 },
    });
  });

  it("tells failed, in-progress and untaken courses apart", () => {
    const progress = buildStudentProgress(
      [record("CS101", "FAILED", 2024, "F"), record("CS102", "IN_PROGRESS", 2025)],
      null,
    );
    expect(progress.isCompleted("CS101")).toBe(false);
    expect(progress.isInProgress("CS102")).toBe(true);
    expect(progress.isCompleted("CS102")).toBe(false);
    expect(progress.getStudentStatus("CS103").status).toBe("NOT_TAKEN");
  });
});
