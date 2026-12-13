import {
  CourseRelationType,
  CourseSource,
  Prisma,
  ProcessingStatus,
  SourceType,
  StudentDocumentType,
} from "../generated/prisma/client.js";
import { prisma } from "../libs/prisma.js";
import type { MajorData, UpdateProfileBody } from "../schemas/me.schema.js";

export const getUserWithProfile = async (id: string) => {
  // A deleted account is treated as gone: /me answers 401 and the app signs out.
  return prisma.user.findUnique({
    where: { id, isDeleted: false },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      emailVerified: true,
      studentProfile: {
        select: {
          yearOfStudy: true,
          onboardingCompletedAt: true,
          university: {
            select: {
              id: true,
              name: true,
              shortName: true,
              country: true,
              city: true,
              website: true,
              catalogYear: true,
              sources: {
                select: {
                  errorMessage: true,
                  lastProcessedAt: true,
                  lastFetchedAt: true,
                  uploadedById: true,
                },
              },
            },
          },
          major: {
            select: {
              id: true,
              universityId: true,
              name: true,
              degreeType: true,
              totalRequiredCredits: true,
            },
          },
          _count: {
            select: {
              documents: { where: { type: StudentDocumentType.TRANSCRIPT } },
            },
          },
        },
      },
    },
  });
};

const universitySelect = (major: string) =>
  ({
    id: true,
    name: true,
    shortName: true,
    country: true,
    city: true,
    website: true,
    catalogYear: true,
    sources: {
      select: {
        title: true,
        url: true,
        errorMessage: true,
        lastProcessedAt: true,
        lastFetchedAt: true,
      },
      orderBy: { lastProcessedAt: { sort: "desc", nulls: "last" } },
    },
    majors: {
      where: { name: { equals: major, mode: "insensitive" } },
      select: {
        id: true,
        universityId: true,
        name: true,
        degreeType: true,
        totalRequiredCredits: true,
      },
      take: 1,
    },
    _count: { select: { majors: true } },
  }) as const satisfies Prisma.UniversitySelect;

export const listUniversities = async () => {
  return prisma.university.findMany({
    select: { id: true, name: true, shortName: true, country: true },
  });
};

export const findOrCreateUniversity = async ({
  name,
  country,
  city,
  major,
}: {
  name: string;
  country: string;
  city: string;
  major: string;
}) => {
  const { id } = await prisma.university.upsert({
    where: { name_country: { name, country } },
    create: { name, country, city },
    update: {},
    select: { id: true },
  });

  return getUniversityById(id, major);
};

const universityPortalSelect = {
  city: true,
  country: true,
  website: true,
  portalUrl: true,
  portalAllowedHosts: true,
  portalCheckedAt: true,
} as const satisfies Prisma.UniversitySelect;

export const getUniversityPortal = async (id: string) => {
  return prisma.university.findUnique({
    where: { id },
    select: { id: true, name: true, ...universityPortalSelect },
  });
};

/**
 * Saves what portal discovery found. Never overwrites a portal URL that is already
 * set (an admin may have entered it while the AI was searching), nor an existing website.
 */
export const saveDiscoveredPortal = async (
  id: string,
  found: {
    website: string | null;
    portalUrl: string | null;
    portalAllowedHosts: string[];
  },
) => {
  const portalCheckedAt = new Date();
  await prisma.$transaction([
    prisma.university.updateMany({
      where: { id },
      data: { portalCheckedAt },
    }),
    ...(found.portalUrl
      ? [
          prisma.university.updateMany({
            where: { id, portalUrl: null },
            data: {
              portalUrl: found.portalUrl,
              portalAllowedHosts: found.portalAllowedHosts,
            },
          }),
        ]
      : []),
    ...(found.website
      ? [
          prisma.university.updateMany({
            where: { id, website: null },
            data: { website: found.website },
          }),
        ]
      : []),
  ]);
};

export const getUniversityById = async (id: string, major: string) => {
  const university = await prisma.university.findUniqueOrThrow({
    where: { id },
    select: universitySelect(major),
  });

  const courseCount = await prisma.course.count({
    where: { major: { universityId: id } },
  });

  return { ...university, courseCount };
};

export const saveUniversitySelection = async (
  userId: string,
  universityId: string,
  majorId: string | null,
) => {
  return prisma.studentProfile.upsert({
    where: { userId },
    create: { userId, universityId, majorId },
    update: { universityId, majorId },
    select: { id: true },
  });
};

// The name lives on User and the year of study on StudentProfile; both are saved
// together, so a failure can't leave half of the change applied.
export const updateProfile = async (
  userId: string,
  { name, yearOfStudy }: UpdateProfileBody,
) => {
  await prisma.$transaction(async (tx) => {
    if (name !== undefined)
      await tx.user.update({ where: { id: userId }, data: { name } });
    if (yearOfStudy !== undefined)
      await tx.studentProfile.upsert({
        where: { userId },
        create: { userId, yearOfStudy },
        update: { yearOfStudy },
        select: { id: true },
      });
  });
};

export const completeOnboarding = async (userId: string) => {
  return prisma.studentProfile.update({
    where: { userId },
    data: { onboardingCompletedAt: new Date() },
    select: { id: true },
  });
};

export const getSelection = async (userId: string) => {
  return prisma.studentProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      university: {
        select: { id: true, name: true, ...universityPortalSelect },
      },
      major: { select: { id: true, name: true } },
    },
  });
};

export const listMajorCourses = async (majorId: string) => {
  return prisma.course.findMany({
    where: { majorId },
    select: { id: true, code: true },
  });
};

const documentSelect = {
  id: true,
  type: true,
  fileName: true,
  mimeType: true,
  fileSize: true,
  status: true,
  errorMessage: true,
  processedAt: true,
  createdAt: true,
} as const satisfies Prisma.StudentDocumentSelect;

export const listDocuments = async (
  userId: string,
  type?: StudentDocumentType,
) => {
  return prisma.studentDocument.findMany({
    where: { student: { userId }, ...(type && { type }) },
    select: documentSelect,
    orderBy: { createdAt: "desc" },
  });
};

export const saveDocuments = async (
  studentId: string,
  documents: {
    type: StudentDocumentType;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    fileSize: number;
  }[],
  records: Omit<Prisma.AcademicRecordCreateManyInput, "studentId">[],
) => {
  return prisma.$transaction(async (tx) => {
    await tx.academicRecord.deleteMany({ where: { studentId } });
    await tx.academicRecord.createMany({
      data: records.map((record) => ({ ...record, studentId })),
    });

    const now = new Date();
    return tx.studentDocument.createManyAndReturn({
      data: documents.map((document) => ({
        ...document,
        studentId,
        status: ProcessingStatus.COMPLETED,
        processedAt: now,
      })),
      select: documentSelect,
    });
  });
};

export const getStudentUniversitySources = async (userId: string) => {
  return prisma.studentProfile.findUnique({
    where: { userId },
    select: {
      university: {
        select: {
          sources: {
            select: {
              id: true,
              title: true,
              sourceType: true,
              errorMessage: true,
              lastFetchedAt: true,
              lastProcessedAt: true,
              createdAt: true,
            },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });
};

const sourceTypes = {
  pdf: SourceType.PDF,
  html: SourceType.HTML,
  image: SourceType.IMAGE,
};

export const saveMajorData = async (
  universityId: string,
  major: NonNullable<MajorData["major"]>,
  courses: MajorData["courses"],
  sources: {
    title?: string;
    url: string;
    type: "pdf" | "html" | "image";
    uploadedById?: string;
  }[],
) => {
  return prisma.$transaction(async (tx) => {
    const savedMajor = await tx.major.upsert({
      where: { universityId_name: { universityId, name: major.name } },
      create: {
        universityId,
        name: major.name,
        totalRequiredCredits: major.totalRequiredCredits,
      },
      update:
        major.totalRequiredCredits === null
          ? {}
          : { totalRequiredCredits: major.totalRequiredCredits },
      select: {
        id: true,
        universityId: true,
        name: true,
        degreeType: true,
        totalRequiredCredits: true,
      },
    });

    await tx.course.createMany({
      data: courses.map((course) => ({
        majorId: savedMajor.id,
        code: course.code,
        name: course.name,
        description: course.description,
        credits: course.credits,
        category: course.category,
        offeredTerms: course.offeredTerms,
        source: CourseSource.AI_EXTRACTED,
      })),
      skipDuplicates: true,
    });

    const savedCourses = await tx.course.findMany({
      where: { majorId: savedMajor.id },
      select: { id: true, code: true },
    });
    const idByCode = new Map(savedCourses.map((c) => [c.code, c.id]));

    const requisites = courses.flatMap((course) => {
      const courseId = idByCode.get(course.code);
      if (!courseId) return [];

      return [
        ...course.prerequisites.map((code) => ({
          code,
          relationType: CourseRelationType.PREREQUISITE,
        })),
        ...course.corequisites.map((code) => ({
          code,
          relationType: CourseRelationType.COREQUISITE,
        })),
      ].flatMap(({ code, relationType }) => {
        const requiredCourseId = idByCode.get(code);
        if (!requiredCourseId || requiredCourseId === courseId) return [];
        return [{ courseId, requiredCourseId, relationType }];
      });
    });

    await tx.coursePrerequisite.createMany({
      data: requisites,
      skipDuplicates: true,
    });

    const now = new Date();
    await tx.courseMaterialSource.createMany({
      data: sources.map((source) => ({
        universityId,
        title: source.title ?? null,
        url: source.url,
        sourceType: sourceTypes[source.type],
        uploadedById: source.uploadedById ?? null,
        lastFetchedAt: now,
        lastProcessedAt: now,
      })),
      skipDuplicates: true,
    });

    return savedMajor;
  });
};
