import type { TermDto } from "../../src/types/app.dto.js";
import { scheduleCourses, type PendingCourse } from "../../src/services/me/what-if/scheduler.js";
import { nextSemester } from "../../src/services/shared/terms.js";
import { makeCourse } from "../helpers/courses.js";

// Index 0 is Fall 2026, 1 is Spring 2027, and so on.
const termAt = (index: number) => {
  let term: TermDto = { term: "FALL", year: 2026 };
  for (let i = 0; i < index; i++) term = nextSemester(term);
  return term;
};

const schedule = (pending: PendingCourse[], done: string[] = [], maxCredits = 16) => {
  const result = scheduleCourses(pending, new Set(done), termAt, maxCredits, 6);
  return {
    codes: result.semesters.map((s) => s.courses.map((c) => c.code)),
    unscheduled: result.unscheduled,
  };
};

describe("scheduleCourses", () => {
  const cs1 = makeCourse("CS1");
  const cs2 = makeCourse("CS2", { prerequisites: [cs1] });

  it("puts a course after its prerequisite", () => {
    expect(schedule([{ course: cs2, earliest: 0 }, { course: cs1, earliest: 0 }]).codes).toEqual([
      ["CS1"],
      ["CS2"],
    ]);
  });

  it("schedules right away when the prerequisite is already done", () => {
    expect(schedule([{ course: cs2, earliest: 0 }], ["CS1"]).codes).toEqual([["CS2"]]);
  });

  it("reports a course whose prerequisite is never taken", () => {
    expect(schedule([{ course: cs2, earliest: 0 }])).toEqual({ codes: [], unscheduled: ["CS2"] });
  });

  it("waits for a term the course is offered in", () => {
    const spring = makeCourse("SPR1", { offeredTerms: ["SPRING"] });
    expect(schedule([{ course: spring, earliest: 0 }]).codes).toEqual([[], ["SPR1"]]);
  });

  it("never goes over the credit limit", () => {
    const pending = ["A", "B", "C"].map((code) => ({ course: makeCourse(code), earliest: 0 }));
    expect(schedule(pending, [], 6).codes).toEqual([["A", "B"], ["C"]]);
  });

  it("makes dependent courses wait for the retake of a failed one", () => {
    const failed: PendingCourse = { course: cs1, earliest: 0, fails: true };
    const retake: PendingCourse = { course: cs1, earliest: 1, after: failed };
    expect(schedule([failed, retake, { course: cs2, earliest: 1 }]).codes).toEqual([
      ["CS1"],
      ["CS1"],
      ["CS2"],
    ]);
  });
});
