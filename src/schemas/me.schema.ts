import z from "zod";
import {
  AcademicRecordStatus,
  CourseCategory,
  LetterGrade,
  SourceType,
  StudentDocumentType,
  Term,
  YearOfStudy,
} from "../generated/prisma/enums.js";

const MAX_SOURCE_FILE_SIZE = 25 * 1024 * 1024;
const MAX_SOURCES_TOTAL_SIZE = 150 * 1024 * 1024;

const signature = (buffer: Buffer, start: number, end: number): string =>
  buffer.subarray(start, end).toString("latin1");

const detectSourceType = (buffer: Buffer): SourceType | null => {
  if (signature(buffer, 0, 4) === "%PDF") return SourceType.PDF;

  const isPng = signature(buffer, 0, 8) === "\x89PNG\r\n\x1a\n";
  const isJpeg = signature(buffer, 0, 3) === "\xff\xd8\xff";
  const isWebp =
    signature(buffer, 0, 4) === "RIFF" && signature(buffer, 8, 12) === "WEBP";
  if (isPng || isJpeg || isWebp) return SourceType.IMAGE;

  return null;
};

// unsupportedTypeStatus, when set, is put on the issue for a file whose bytes
// aren't a PDF or image, and validateFiles responds with that status.
const uploadedFileSchema = (unsupportedTypeStatus?: number) =>
  z
    .object({
      originalname: z.string(),
      size: z
        .number()
        .int()
        .positive({ error: "File is empty" })
        .max(MAX_SOURCE_FILE_SIZE, { error: "Each file must be 25 MB or smaller" }),
      mimetype: z.string(),
      buffer: z.instanceof(Buffer),
    })
    .transform((file, ctx) => {
      const sourceType = detectSourceType(file.buffer);
      if (!sourceType) {
        ctx.issues.push({
          code: "custom",
          message: "File must be a PDF, PNG, JPEG or WebP",
          input: file,
          ...(unsupportedTypeStatus && {
            params: { status: unsupportedTypeStatus },
          }),
        });
        return z.NEVER;
      }

      return { ...file, sourceType };
    });

// 1–20 non-empty files, ≤ 25 MB each and ≤ 150 MB total. The type is read
// from the file's bytes, not its extension or mimetype.
const uploadedFilesSchema = (unsupportedTypeStatus?: number) =>
  z
    .array(uploadedFileSchema(unsupportedTypeStatus), {
      error: "Upload at least one file",
    })
    .min(1, { error: "Upload at least one file" })
    .max(20, { error: "Upload at most 20 files" })
    .refine(
      (files) =>
        files.reduce((total, file) => total + file.size, 0) <=
        MAX_SOURCES_TOTAL_SIZE,
      {
        error: "Files must be 150 MB or smaller in total",
        params: { status: 413 },
      },
    );

/**
 * uploadSourcesSchema validates the files of POST /me/university/sources.
 * A file of an unsupported type is a 400.
 */
export const uploadSourcesSchema = uploadedFilesSchema();

/**
 * uploadDocumentFilesSchema validates the files of POST /me/documents, with
 * the same limits as the sources. A file of an unsupported type is a 415.
 */
export const uploadDocumentFilesSchema = uploadedFilesSchema(415);

/** UploadSourcesInput is the validated files, each with its detected sourceType. */
export type UploadSourcesInput = z.infer<typeof uploadSourcesSchema>;

export const PLACE_NAME = /^[\p{L}\p{M}\s.'’()-]+$/u;

/**
 * selectUniversitySchema validates the PUT /me/university request body.
 * Same rules as the frontend's universityStepSchema: every field is trimmed,
 * country and city are letters only.
 */
export const selectUniversitySchema = z.object({
  name: z
    .string({ error: "University name is required" })
    .trim()
    .min(1, { error: "University name is required" })
    .min(3, { error: "Enter your university's full name" })
    .max(120, { error: "Use 120 characters or fewer" }),
  country: z
    .string({ error: "Country is required" })
    .trim()
    .min(1, { error: "Country is required" })
    .min(2, { error: "Enter the full country name" })
    .max(60, { error: "Use 60 characters or fewer" })
    .regex(PLACE_NAME, { error: "Use letters only" }),
  city: z
    .string({ error: "City is required" })
    .trim()
    .min(1, { error: "City is required" })
    .max(80, { error: "Use 80 characters or fewer" })
    .regex(PLACE_NAME, { error: "Use letters only" }),
  major: z
    .string({ error: "Major is required" })
    .trim()
    .min(1, { error: "Major is required" })
    .min(2, { error: "Enter your major's full name" })
    .max(100, { error: "Use 100 characters or fewer" }),
});

/** SelectUniversityBody is the validated body: { name, country, city, major }. */
export type SelectUniversityBody = z.infer<typeof selectUniversitySchema>;

/**
 * updateProfileSchema validates the PATCH /me/profile request body.
 * At least one field is required and unknown fields are rejected.
 */
export const updateProfileSchema = z
  .strictObject({
    name: z
      .string({ error: "Name must be text" })
      .trim()
      .min(1, { error: "Name is required" })
      .max(100, { error: "Name must be at most 100 characters" })
      .exactOptional(),
    yearOfStudy: z
      .enum(YearOfStudy, { error: "Select a valid year of study" })
      .exactOptional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    error: "Send at least one field to update",
  });

/** UpdateProfileBody is the validated body: { name?, yearOfStudy? }. */
export type UpdateProfileBody = z.infer<typeof updateProfileSchema>;

/** yearOfStudySchema validates the PUT /me/year-of-study request body. */
export const yearOfStudySchema = z.object({
  yearOfStudy: z.enum(YearOfStudy, { error: "Select a valid year of study" }),
});

/** YearOfStudyBody is the validated body: { yearOfStudy }. */
export type YearOfStudyBody = z.infer<typeof yearOfStudySchema>;

/**
 * majorDataSchema validates the course extraction AI's reply.
 * major is null when the sources had nothing about the requested major.
 */
export const majorDataSchema = z.object({
  major: z
    .object({
      name: z.string().min(1),
      totalRequiredCredits: z.number().int().min(1).max(300).nullable(),
    })
    .nullable(),
  courses: z.array(
    z.object({
      code: z.string().min(1),
      name: z.string().min(1),
      description: z.string().nullable(),
      credits: z.number().int().min(0),
      category: z.enum(CourseCategory),
      offeredTerms: z.array(z.enum(Term)).default([]),
      prerequisites: z.array(z.string()),
      corequisites: z.array(z.string()),
    }),
  ),
});

/** MajorData is the validated AI reply: { major, courses }. */
export type MajorData = z.infer<typeof majorDataSchema>;

/**
 * uploadDocumentsBodySchema validates the text fields of POST /me/documents.
 * The files themselves go through uploadSourcesSchema.
 */
export const uploadDocumentsBodySchema = z.object({
  type: z
    .enum(StudentDocumentType, { error: "Select a valid document type" })
    .default(StudentDocumentType.TRANSCRIPT),
});

/** UploadDocumentsBody is the validated body: { type }. */
export type UploadDocumentsBody = z.infer<typeof uploadDocumentsBodySchema>;

/** documentsQuerySchema validates the GET /me/documents query: an optional type filter. */
export const documentsQuerySchema = z.object({
  type: z
    .enum(StudentDocumentType, { error: "Select a valid document type" })
    .optional(),
});

/** DocumentsQuery is the validated query: { type? }. */
export type DocumentsQuery = z.infer<typeof documentsQuerySchema>;

/** transcriptDataSchema validates the transcript extraction AI's reply. */
export const transcriptDataSchema = z.object({
  records: z.array(
    z.object({
      code: z.string().min(1),
      status: z.enum(AcademicRecordStatus),
      grade: z.enum(LetterGrade).nullable(),
      term: z.enum(Term),
      year: z.number().int().min(1950).max(2100),
    }),
  ),
});

/** TranscriptData is the validated AI reply: { records }. */
export type TranscriptData = z.infer<typeof transcriptDataSchema>;
