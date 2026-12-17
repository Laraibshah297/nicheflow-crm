import { z } from "zod";

/** Account settings forms (client + AccountService). */
export const profileSchema = z.object({ name: z.string().trim().min(2, "Enter your name").max(80) });

export const changePasswordSchema = z
  .object({
    current: z.string().min(1, "Enter your current password").max(128),
    password: z.string().min(8, "At least 8 characters").max(128),
    confirm: z.string().max(128),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords don't match" })
  .refine((v) => v.password !== v.current, { path: ["password"], message: "Choose a password you haven't used here" });

/** A 6-digit authenticator code, or a recovery code where allowed. */
export const otpCodeSchema = z.object({ code: z.string().trim().min(6, "Enter the 6-digit code").max(20) });

export const disableTotpSchema = z.object({
  password: z.string().min(1, "Enter your password").max(128),
  code: z.string().trim().min(6, "Enter a code from your app or a recovery code").max(20),
});

export const deleteAccountSchema = z.object({
  password: z.string().max(128).optional().default(""),
  confirm: z.literal("DELETE", { error: "Type DELETE to confirm" }),
});

export const VERIFY_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export type ProfileInput = z.infer<typeof profileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
