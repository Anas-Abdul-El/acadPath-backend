-- The student-portal URL used for transcript import moves from env vars
-- (PORTAL_START_URL / PORTAL_ALLOWED_HOSTS) to each university.

-- AlterTable
ALTER TABLE "University" ADD COLUMN     "portalUrl" TEXT,
ADD COLUMN     "portalAllowedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Keep LIU working with the values the env defaults used to provide.
UPDATE "University"
SET "portalUrl" = 'https://syslbv4.liu.edu.lb/login/',
    "portalAllowedHosts" = ARRAY['liu.edu.lb']
WHERE "shortName" = 'LIU' OR "name" ILIKE 'Lebanese International University';
