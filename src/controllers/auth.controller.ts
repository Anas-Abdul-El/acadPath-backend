import type { Request, Response, NextFunction, CookieOptions } from "express";
import type {
  ChangePasswordInput,
  DeleteAccountInput,
  LoginInput,
  RefreshTokenInput,
  ResendVerificationInput,
  SigninInput,
  VerifyEmailInput,
} from "../schemas/auth.schema.js";
import AppErr from "../libs/appErr.js";
import * as authService from "../services/auth/index.js";
import { authConfig } from "../config/auth.js";
import type {
  LoginOutput,
  RefreshOutput,
  SignupPendingOutput,
  VerifyEmailOutput,
} from "../types/auth.dto.js";

const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: authConfig.refreshCookiePath,
};

export const signIn = async (
  req: Request<{}, {}, SigninInput, {}>,
  res: Response<SignupPendingOutput>,
) => {
  const { email } = await authService.signIn(req.body);

  // 202 Accepted: the sign-up is saved, but the account only exists once the email is verified.
  res.status(202).send({ data: { email } });
};

export const login = async (
  req: Request<{}, {}, LoginInput, {}>,
  res: Response<LoginOutput>,
  next: NextFunction,
) => {
  const { user, accessToken, refreshToken } = await authService.login(
    req.body,
  );

  res.cookie(authConfig.refreshCookieName, refreshToken, {
    ...refreshCookieOptions,
    maxAge: authConfig.refreshTokenTtlMs,
  });

  res.send({
    data: {
      user,
      accessToken,
    },
  });
};

export const refresh = async (req: Request, res: Response<RefreshOutput>) => {
  const { refreshToken: oldRefreshToken } = res.locals
    .cookies as RefreshTokenInput;

  const { accessToken, refreshToken } =
    await authService.refresh(oldRefreshToken);

  res.cookie(authConfig.refreshCookieName, refreshToken, {
    ...refreshCookieOptions,
    maxAge: authConfig.refreshTokenTtlMs,
  });

  res.send({ data: { accessToken } });
};

export const logout = async (req: Request, res: Response) => {
  const refreshToken: unknown = req.cookies?.refreshToken;
  if (typeof refreshToken === "string") await authService.logout(refreshToken);

  res.clearCookie(authConfig.refreshCookieName, refreshCookieOptions);
  res.sendStatus(204);
};

export const verifyEmail = async (
  req: Request<{}, {}, VerifyEmailInput, {}>,
  res: Response<VerifyEmailOutput>,
) => {
  const { user, accessToken, refreshToken } = await authService.verifyEmail(
    req.body.token,
  );

  res.cookie(authConfig.refreshCookieName, refreshToken, {
    ...refreshCookieOptions,
    maxAge: authConfig.refreshTokenTtlMs,
  });
  res.status(201).send({ data: { user, accessToken } });
};

export const resendVerificationEmail = async (
  req: Request<{}, {}, ResendVerificationInput, {}>,
  res: Response,
) => {
  await authService.resendVerificationEmail(req.body.email);
  res.sendStatus(204);
};

export const changePassword = async (
  req: Request<{}, {}, ChangePasswordInput, {}>,
  res: Response<RefreshOutput>,
) => {
  const authUser = res.locals.user;
  if (!authUser) throw new AppErr("Missing or malformed access token", 401);

  const { accessToken, refreshToken } = await authService.changePassword(
    authUser.id,
    req.body,
  );

  // The old sessions are gone, so this device gets a new refresh cookie too.
  res.cookie(authConfig.refreshCookieName, refreshToken, {
    ...refreshCookieOptions,
    maxAge: authConfig.refreshTokenTtlMs,
  });
  res.send({ data: { accessToken } });
};

export const deleteAccount = async (
  req: Request<{}, {}, DeleteAccountInput, {}>,
  res: Response,
) => {
  const authUser = res.locals.user;
  if (!authUser) throw new AppErr("Missing or malformed access token", 401);

  await authService.deleteAccount(authUser.id, req.body);

  res.clearCookie(authConfig.refreshCookieName, refreshCookieOptions);
  res.sendStatus(204);
};
