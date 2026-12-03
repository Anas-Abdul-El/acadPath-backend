import { Router } from "express";
import {
  authenticate,
  validateBody,
  validateCookie,
} from "../middlewares/index.js";
import * as authSchema from "../schemas/auth.schema.js";
import catchAsync from "../utils/catchAsync.js";
import { authLimiter } from "../config/limiter.js";
import authController from "../controllers/index.js";

const authRouter: Router = Router();

authRouter.use(authLimiter);

authRouter.post(
  "/login",
  validateBody(authSchema.loginSchema),
  catchAsync(authController.login),
);

authRouter.post(
  "/signin",
  validateBody(authSchema.signinSchema),
  catchAsync(authController.signIn),
);

authRouter.post(
  "/refresh",
  validateCookie(authSchema.refreshTokenSchema, 401),
  catchAsync(authController.refresh),
);

authRouter.post("/logout", catchAsync(authController.logout));

// Public: the link in the email may be opened on a device where the student isn't signed in.
authRouter.post(
  "/verify-email",
  validateBody(authSchema.verifyEmailSchema),
  catchAsync(authController.verifyEmail),
);

authRouter.post(
  "/verify-email/resend",
  authenticate,
  catchAsync(authController.resendVerificationEmail),
);

export default authRouter;
