import type { User } from "../generated/prisma/client.js";

/** A user as it is sent to the client: UserDto in dto.md. */
export type PublicUser = Pick<User, "id" | "name" | "email" | "role" | "emailVerified">;

export interface SigninOutput {
  data: {
    user: PublicUser;
    accessToken: string;
  };
}

export type LoginOutput = SigninOutput;

export interface RefreshOutput {
  data: {
    accessToken: string;
  };
}

/** Sign-up answer: nothing is created yet, the link was emailed to `email`. */
export interface SignupPendingOutput {
  data: {
    email: string;
  };
}

/** Verifying the email creates the account and signs the student in, like login. */
export type VerifyEmailOutput = SigninOutput;
