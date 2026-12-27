import type { MajorCourse } from "../../src/services/shared/courses.js";

type CourseOptions = {
  credits?: number;
  offeredTerms?: MajorCourse["offeredTerms"];
  prerequisites?: MajorCourse[];
  corequisites?: MajorCourse[];
};

/** A course as the repository returns it. Its id is its code, to keep assertions readable. */
export const makeCourse = (
  code: string,
  { credits = 3, offeredTerms = [], prerequisites = [], corequisites = [] }: CourseOptions = {},
): MajorCourse => {
  const link = (relationType: "PREREQUISITE" | "COREQUISITE") => (course: MajorCourse) => ({
    relationType,
    requiredCourse: { id: course.id, code: course.code, name: course.name },
  });
  return {
    id: code,
    majorId: "major-1",
    code,
    name: `${code} course`,
    description: null,
    credits,
    category: "MAJOR_REQUIREMENT",
    offeredTerms,
    requisites: [
      ...prerequisites.map(link("PREREQUISITE")),
      ...corequisites.map(link("COREQUISITE")),
    ],
  };
};
