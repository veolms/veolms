import {
  authMessageResponseSchema,
  emailVerificationSendRequestSchema,
  emailVerificationVerifyRequestSchema,
  phoneCodeStatusQuerySchema,
  phoneCodeStatusResponseSchema,
  phoneVerificationSendRequestSchema,
  phoneVerificationVerifyRequestSchema,
  otpSendRequestSchema,
  otpSendResponseSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { acceptTextJsonBody } from "../../../lib/text-json-body.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createOtpController } from "./otp.controller.ts";

const otpRoutes: RoutePlugin = async (app, options) => {
  const context = createAuthContext(options);
  const controller = createOtpController(context);

  app.post(
    "/auth/otp/send",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated, so the per-identifier checks in otp.service.ts are
      // not enough on their own — an attacker can rotate identifiers from a
      // single IP to bypass them. This caps sends per IP regardless of which
      // identifier is being targeted.
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "sendOtp",
        tags: ["Auth"],
        summary: "Send login/register OTP",
        description:
          "Dispatches a secure 6-digit verification code via email or SMS.",
        body: otpSendRequestSchema,
        response: {
          200: jsonResponse(
            "OTP dispatched successfully.",
            otpSendResponseSchema,
          ),
          400: errorResponse("Validation error or missing parameters."),
          404: errorResponse(
            "The phone number is not an account's confirmed number (PHONE_NOT_REGISTERED).",
          ),
          422: errorResponse(
            "The number does not use WhatsApp (PHONE_NOT_ON_WHATSAPP).",
          ),
          429: errorResponse("Rate limit exceeded."),
          503: errorResponse("Verification code could not be delivered."),
        },
      },
    },
    controller.send,
  );

  app.post(
    "/auth/me/phone/otp/send",
    {
      // A number that belongs to another account is refused before any code
      // is sent, so the daily send allowance never slows a caller who is
      // testing numbers. This does.
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "sendPhoneVerificationOtp",
        tags: ["Auth"],
        summary: "Send mobile verification OTP",
        description:
          "Sends a verification code to a mobile number for the authenticated account.",
        body: phoneVerificationSendRequestSchema,
        response: {
          200: jsonResponse(
            "Mobile verification OTP dispatched successfully.",
            otpSendResponseSchema,
          ),
          400: errorResponse("Validation error or missing parameters."),
          404: errorResponse("User account was not found."),
          409: errorResponse("Phone number is already in use."),
          422: errorResponse(
            "The number does not use WhatsApp (PHONE_NOT_ON_WHATSAPP).",
          ),
          429: errorResponse("Rate limit exceeded."),
          503: errorResponse("Verification code could not be delivered."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.sendPhoneVerification,
  );

  app.get(
    "/auth/me/phone/otp/status",
    {
      // The dialog asks every few seconds while it waits for a WhatsApp code.
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "getPhoneCodeStatus",
        tags: ["Auth"],
        summary: "Delivery status of the last WhatsApp code",
        description:
          "How the newest WhatsApp verification code sent to this number for the signed-in account is doing (none, pending, sent, delivered, read, failed), so the page can say when the number does not use WhatsApp.",
        querystring: phoneCodeStatusQuerySchema,
        response: {
          200: jsonResponse(
            "Delivery status of the last WhatsApp code.",
            phoneCodeStatusResponseSchema,
          ),
          400: errorResponse("Validation error or missing parameters."),
          429: errorResponse("Rate limit exceeded."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.phoneCodeStatus,
  );

  app.post(
    "/auth/me/phone/otp/verify",
    {
      // Six-digit code space, and each wrong guess here costs the caller
      // nothing but one of five attempts on a code they can request again.
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "verifyPhoneNumber",
        tags: ["Auth"],
        summary: "Verify mobile number",
        description:
          "Verifies the mobile OTP and attaches the confirmed number to the authenticated account.",
        body: phoneVerificationVerifyRequestSchema,
        response: {
          200: jsonResponse(
            "Mobile number verified successfully.",
            authMessageResponseSchema,
          ),
          400: errorResponse(
            "Validation error, missing parameters, or invalid verification code.",
          ),
          401: errorResponse("Verification code is invalid or expired."),
          404: errorResponse("User account was not found."),
          409: errorResponse("Phone number is already in use."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.verifyPhoneNumber,
  );

  app.post(
    "/auth/me/email/otp/send",
    {
      // The same per-address limit as the mobile route above.
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "sendEmailVerificationOtp",
        tags: ["Auth"],
        summary: "Send email verification OTP",
        description:
          "Sends a verification code to the authenticated account's email address.",
        body: emailVerificationSendRequestSchema,
        response: {
          200: jsonResponse(
            "Email verification OTP dispatched successfully.",
            authMessageResponseSchema,
          ),
          400: errorResponse("No email address is available to verify."),
          404: errorResponse("User account was not found."),
          429: errorResponse("Rate limit exceeded."),
          503: errorResponse("Verification code could not be delivered."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.sendEmailVerification,
  );

  app.post(
    "/auth/me/email/otp/verify",
    {
      // As for the mobile code: a six-digit code space, and a wrong guess
      // costs only one of five attempts on a code that can be requested
      // again.
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "verifyEmailAddress",
        tags: ["Auth"],
        summary: "Verify email address",
        description: "Verifies the email OTP for the authenticated account.",
        body: emailVerificationVerifyRequestSchema,
        response: {
          200: jsonResponse(
            "Email address verified successfully.",
            authMessageResponseSchema,
          ),
          400: errorResponse(
            "No email address is available to verify, or invalid verification code.",
          ),
          401: errorResponse("Verification code is invalid or expired."),
          404: errorResponse("User account was not found."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.verifyEmail,
  );
};

export default otpRoutes;
