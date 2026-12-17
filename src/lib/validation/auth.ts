import { z } from "zod";

/** Shared by client forms (RHF resolver) and the server (AuthService / actions). */
export const signUpSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(8, "At least 8 characters").max(128),
});
export const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(1, "Enter your password").max(128),
  /** Authenticator or recovery code, only sent on the second step for accounts with 2FA. */
  code: z.string().trim().max(20).optional(),
});
export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
});
export const resetPasswordSchema = z
  .object({
    password: z.string().min(8, "At least 8 characters").max(128),
    confirm: z.string().max(128),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords don't match" });
/** Reset tokens are 32 random bytes, base64url (43 characters). */
export const RESET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
