import { z } from "zod";
import {
  CourseCategory,
  CourseRelationType,
  PlannedCourseStatus,
  Term,
} from "../../../generated/prisma/client.js";
import AppErr from "../../../libs/appErr.js";
import { defineTool, type AgentTool } from "../../../libs/model.js";
import * as appRepo from "../../../repositories/app.repo.js";
import {
  buildStudentProgress,
  gradeLabel,
  normalizeCode,
  requisitesOf,
  termKey,
  termLabel,
  type MajorCourse,
} from "../../shared/index.js";
import { getAcademicSummary } from "../academic/get-academic-summary.service.js";

/**
 * Everything the advisor tools read, loaded once per chat request. The tools are
 * views over it, so the model can look things up without the whole catalog sitting
 * in its prompt. Every lookup is scoped to the signed-in student.
 */
export const loadAdvisorData = async (userId: string) => {
  const summary = await getAcademicSummary(userId);
  const major = summary.student.major;
  if (!major) throw new AppErr("Select your major first", 422);

  const [courses, records, plan] = await Promise.all([
    appRepo.listMajorCoursesWithRequisites(major.id, {}),
    appRepo.listAcademicRecords(userId),
    appRepo.getLatestStudyPlan(userId),
  ]);
  return { summary, major, courses, records, plan };
};

export type AdvisorData = Awaited<ReturnType<typeof loadAdvisorData>>;

const studentStatus = z.enum(["COMPLETED", "FAILED", "IN_PROGRESS", "PLANNED", "NOT_TAKEN"]);
const courseCode = z.string().min(1).describe('The course code, e.g. "CSCI 250"');

export const buildAdvisorTools = (data: AdvisorData): AgentTool[] => {
  const { summary, courses, records, plan } = data;
  const { getStudentStatus, isCompleted, isInProgress } = buildStudentProgress(records, plan);

  const byCode = new Map(courses.map((course) => [normalizeCode(course.code), course]));
  const byId = new Map(courses.map((course) => [course.id, course]));

  const statusOf = (course: { id: string }) => {
    const { status, statusDetail } = getStudentStatus(course.id);
    return {
      status,
      term:
        statusDetail.term && statusDetail.year
          ? termLabel({ term: statusDetail.term, year: statusDetail.year })
          : null,
      grade: statusDetail.grade ? gradeLabel(statusDetail.grade) : null,
    };
  };

  const brief = (course: MajorCourse) => ({
    code: course.code,
    name: course.name,
    credits: course.credits,
    category: course.category,
    ...statusOf(course),
  });

  const ref = (course: { id: string; code: string; name: string }) => ({
    code: course.code,
    name: course.name,
    status: getStudentStatus(course.id).status,
  });

  /** Finds a course by code, or explains why it can't, with close matches. */
  const findCourse = (code: string) => {
    const course = byCode.get(normalizeCode(code));
    if (course) return { course };
    const needle = normalizeCode(code).replace(/\d+/g, "");
    const similar = courses
      .filter((c) => needle && normalizeCode(c.code).startsWith(needle))
      .slice(0, 5)
      .map((c) => `${c.code} ${c.name}`);
    return {
      error: `No course "${code}" in the student's major.`,
      ...(similar.length && { similarCourses: similar }),
    };
  };

  return [
    defineTool({
      name: "get_academic_summary",
      description:
        "The student's university, major, year, GPA, credits (completed, in progress, required, remaining), expected graduation, current term and progress per requirement category. Use for questions about GPA, credits, standing or graduation.",
      parameters: z.object({}),
      run: async () => ({
        student: {
          university: summary.student.university?.name ?? null,
          major: summary.student.major?.name ?? null,
          degreeType: summary.student.major?.degreeType ?? null,
          yearOfStudy: summary.student.yearOfStudy,
        },
        gpa: summary.gpa,
        credits: summary.credits,
        graduation: {
          progressPercent: summary.graduation.progressPercent,
          expected: summary.graduation.expected ? termLabel(summary.graduation.expected) : null,
        },
        currentTerm: summary.currentTerm,
        requirements: summary.requirements,
      }),
    }),

    defineTool({
      name: "search_courses",
      description:
        "Search the courses of the student's major. Every filter is optional; with none it lists all courses. Returns code, name, credits, category and the student's status, term and grade for each.",
      parameters: z.object({
        query: z.string().optional().describe("Words to match in the code, name or description"),
        category: z.enum(CourseCategory).optional(),
        status: studentStatus.optional().describe("Only courses with this status for the student"),
        offeredIn: z.enum(Term).optional().describe("Only courses offered in this term"),
      }),
      run: async ({ query, category, status, offeredIn }) => {
        const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
        const matches = courses.filter((course) => {
          if (category && course.category !== category) return false;
          if (offeredIn && !course.offeredTerms.includes(offeredIn)) return false;
          if (status && getStudentStatus(course.id).status !== status) return false;
          const text = `${course.code} ${normalizeCode(course.code)} ${course.name} ${course.description ?? ""}`.toLowerCase();
          return words.every((word) => text.includes(word));
        });
        return { count: matches.length, courses: matches.slice(0, 60).map(brief) };
      },
    }),

    defineTool({
      name: "get_course",
      description:
        "Full details of one course: description, credits, category, offered terms, prerequisites and corequisites (with the student's status in each), the courses it unlocks, and the student's own status, term and grade in it.",
      parameters: z.object({ code: courseCode }),
      run: async ({ code }) => {
        const found = findCourse(code);
        if (!found.course) return found;
        const { course } = found;
        const unlocks = courses.filter((other) =>
          requisitesOf(other, CourseRelationType.PREREQUISITE).some((r) => r.id === course.id),
        );
        return {
          ...brief(course),
          description: course.description,
          offeredTerms: course.offeredTerms,
          prerequisites: requisitesOf(course, CourseRelationType.PREREQUISITE).map(ref),
          corequisites: requisitesOf(course, CourseRelationType.COREQUISITE).map(ref),
          unlocks: unlocks.map(ref),
        };
      },
    }),

    defineTool({
      name: "check_eligibility",
      description:
        "Checks whether the student can take a course: prerequisites completed, prerequisites still in progress, corequisites to take at the same time, and whether it is offered in a given term. Use this before saying a student can or can't take a course.",
      parameters: z.object({
        code: courseCode,
        term: z.enum(Term).optional().describe("The term they want to take it in"),
      }),
      run: async ({ code, term }) => {
        const found = findCourse(code);
        if (!found.course) return found;
        const { course } = found;

        const prerequisites = requisitesOf(course, CourseRelationType.PREREQUISITE);
        const corequisites = requisitesOf(course, CourseRelationType.COREQUISITE);
        const missing = prerequisites.filter((r) => !isCompleted(r.id) && !isInProgress(r.id));
        const pending = prerequisites.filter((r) => !isCompleted(r.id) && isInProgress(r.id));
        const offeredInTerm =
          !term || course.offeredTerms.length === 0 ? null : course.offeredTerms.includes(term);

        return {
          course: `${course.code} ${course.name}`,
          alreadyCompleted: isCompleted(course.id),
          eligible: missing.length === 0 && pending.length === 0 && offeredInTerm !== false,
          missingPrerequisites: missing.map(ref),
          prerequisitesInProgress: pending.map(ref),
          corequisitesNotCompleted: corequisites.filter((r) => !isCompleted(r.id)).map(ref),
          offeredTerms: course.offeredTerms,
          offeredInTerm,
          ...(offeredInTerm === null && term && { note: "The catalog doesn't say when it is offered." }),
        };
      },
    }),

    defineTool({
      name: "get_academic_records",
      description:
        "The student's transcript: each course taken with its status (COMPLETED, FAILED, IN_PROGRESS), grade, credits and term, oldest first. Optionally filtered.",
      parameters: z.object({
        status: z.enum(["COMPLETED", "FAILED", "IN_PROGRESS"]).optional(),
        term: z.enum(Term).optional(),
        year: z.number().int().optional(),
      }),
      run: async ({ status, term, year }) => {
        const matches = records
          .filter((r) => (!status || r.status === status) && (!term || r.term === term) && (!year || r.year === year))
          .sort((a, b) => termKey(a) - termKey(b));
        return {
          count: matches.length,
          records: matches.map((r) => ({
            code: r.course.code,
            name: r.course.name,
            credits: r.course.credits,
            status: r.status,
            grade: r.grade ? gradeLabel(r.grade) : null,
            expectedGrade: r.expectedGrade ? gradeLabel(r.expectedGrade) : null,
            term: termLabel(r),
          })),
        };
      },
    }),

    defineTool({
      name: "get_study_plan",
      description:
        "The student's current study plan: each planned semester with its courses and credits. Returns null when they haven't generated a plan.",
      parameters: z.object({}),
      run: async () => {
        if (!plan) return { plan: null };
        return {
          semesters: [...plan.semesters]
            .sort((a, b) => termKey(a) - termKey(b))
            .map((semester) => {
              const planned = semester.courses
                .filter((c) => c.status === PlannedCourseStatus.PLANNED)
                .flatMap((c) => byId.get(c.course.id) ?? []);
              return {
                term: termLabel(semester),
                credits: planned.reduce((sum, c) => sum + c.credits, 0),
                courses: planned.map((c) => ({ code: c.code, name: c.name, credits: c.credits })),
              };
            }),
        };
      },
    }),

    defineTool({
      name: "get_learning_resources",
      description:
        "Saved online learning resources (YouTube, Udemy, Coursera) that help with a course. Only returns resources AcadPath already has; it doesn't search the web.",
      parameters: z.object({ code: courseCode }),
      run: async ({ code }) => {
        const found = findCourse(code);
        if (!found.course) return found;
        const resources = await appRepo.listCourseResources([found.course.id]);
        return {
          count: resources.length,
          resources: resources.map((r) => ({
            title: r.title,
            url: r.url,
            platform: r.platform,
            provider: r.provider,
            format: r.format,
            duration: r.duration,
            difficulty: r.difficulty,
            verified: r.verified,
          })),
        };
      },
    }),
  ];
};
