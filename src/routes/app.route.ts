import { Router } from "express";
import {
  authenticate,
  authorize,
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/index.js";
import {
  academicRecordsQuerySchema,
  advisorChatSchema,
  advisorEmailSchema,
  courseParamsSchema,
  generateStudyPlanSchema,
  planCourseParamsSchema,
  quizSchema,
  resourceSearchSchema,
  studentCoursesQuerySchema,
  updatePlanCourseSchema,
  whatIfSchema,
} from "../schemas/app.schema.js";
import { aiLimiter, emailLimiter } from "../config/limiter.js";
import catchAsync from "../utils/catchAsync.js";
import appController from "../controllers/index.js";

const appRouter: Router = Router();
export const courseRouter: Router = Router();
export const resourceRouter: Router = Router();
export const quizRouter: Router = Router();

appRouter.get(
  "/academic-summary",
  authenticate,
  authorize("STUDENT"),
  catchAsync(appController.getAcademicSummary),
);

appRouter.get(
  "/academic-records",
  authenticate,
  authorize("STUDENT"),
  validateQuery(academicRecordsQuerySchema),
  catchAsync(appController.listAcademicRecords),
);

appRouter.get(
  "/courses",
  authenticate,
  authorize("STUDENT"),
  validateQuery(studentCoursesQuerySchema),
  catchAsync(appController.listCourses),
);

appRouter.get(
  "/study-plan",
  authenticate,
  authorize("STUDENT"),
  catchAsync(appController.getStudyPlan),
);

appRouter.post(
  "/study-plan/generate",
  authenticate,
  authorize("STUDENT"),
  aiLimiter,
  validateBody(generateStudyPlanSchema),
  catchAsync(appController.generateStudyPlan),
);

appRouter.patch(
  "/study-plan/courses/:planCourseId",
  authenticate,
  authorize("STUDENT"),
  validateParams(planCourseParamsSchema),
  validateBody(updatePlanCourseSchema),
  catchAsync(appController.updatePlanCourse),
);

appRouter.post(
  "/what-if",
  authenticate,
  authorize("STUDENT"),
  aiLimiter,
  validateBody(whatIfSchema),
  catchAsync(appController.analyzeWhatIf),
);

appRouter.get(
  "/recommendations",
  authenticate,
  authorize("STUDENT"),
  catchAsync(appController.getRecommendations),
);

appRouter.post(
  "/advisor/chat",
  authenticate,
  authorize("STUDENT"),
  aiLimiter,
  validateBody(advisorChatSchema),
  catchAsync(appController.advisorChat),
);

appRouter.post(
  "/advisor/emails",
  authenticate,
  authorize("STUDENT"),
  emailLimiter,
  validateBody(advisorEmailSchema),
  catchAsync(appController.sendAdvisorEmail),
);

courseRouter.get(
  "/:courseId",
  authenticate,
  validateParams(courseParamsSchema),
  catchAsync(appController.getCourseDetails),
);

resourceRouter.post(
  "/search",
  authenticate,
  authorize("STUDENT"),
  aiLimiter,
  validateBody(resourceSearchSchema),
  catchAsync(appController.searchResources),
);

quizRouter.post(
  "/",
  authenticate,
  authorize("STUDENT"),
  aiLimiter,
  validateBody(quizSchema),
  catchAsync(appController.generateQuiz),
);

export default appRouter;
