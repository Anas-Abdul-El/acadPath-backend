-- The AI now looks up a university's student portal; remember when it last tried.

-- AlterTable
ALTER TABLE "University" ADD COLUMN     "portalCheckedAt" TIMESTAMP(3);
