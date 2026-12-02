import { z } from "zod";
import { emailInput } from "./email-input.ts";

/*
 * The sign-in code's requests. Apart from the rest of the account's
 * contracts (user.ts, which passes them on): the web app's sign-in box checks
 * what is typed against them, and it is part of every page's start; with
 * them came every other account schema, built on every opening (some 0.1 s
 * of a phone's start, 2 Dec 2026).
 */

export const otpSendRequestSchema = z
  .object({
    email: emailInput("Invalid email address")
      .meta({ example: "ada@example.com" })
      .optional(),
    phoneNo: z
      .string()
      .min(8, "Phone number is too short")
      .meta({ example: "+15551234567" })
      .optional(),
    // "sign_in": the code is only for getting into an existing account, so
    // a number that is not an account's confirmed number is refused instead
    // of being sent a sign-up code.
    intent: z.enum(["sign_in"]).optional(),
  })
  .refine((data) => data.email || data.phoneNo, {
    message: "Either email or phone number must be provided",
    path: ["email"],
  });

export const otpVerifyRequestSchema = z
  .object({
    email: emailInput().meta({ example: "ada@example.com" }).optional(),
    phoneNo: z.string().meta({ example: "+15551234567" }).optional(),
    code: z
      .string()
      .length(6, "Code must be exactly 6 digits")
      .regex(/^\d+$/, "Code must contain only digits")
      .meta({ example: "123456" }),
  })
  .refine((data) => data.email || data.phoneNo, {
    message: "Either email or phone number must be provided",
    path: ["email"],
  });
