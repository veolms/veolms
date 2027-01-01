import type {
  EmailVerificationVerifyRequest,
  OtpSendRequest,
  OtpSendResponse,
  PhoneCodeStatusQuery,
  PhoneCodeStatusResponse,
  PhoneVerificationSendRequest,
  PhoneVerificationVerifyRequest,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { config } from "../../../config.ts";
import type { AuthContext } from "../shared/auth.context.ts";
import { resolveIdentifier } from "../shared/auth.utils.ts";

export function createOtpController(context: AuthContext) {
  const { authService, otpService } = context;

  async function send(
    request: FastifyRequest<{ Body: OtpSendRequest }>,
  ): Promise<OtpSendResponse> {
    const { identifier, identifierType } = resolveIdentifier(request.body);
    const channel = await otpService.sendOtp(
      identifier,
      identifierType,
      { ip: request.ip },
      { signInOnly: request.body.intent === "sign_in" },
    );
    const loggedToConsole =
      channel === "email" &&
      config.PRODUCTION_DEPLOYMENT &&
      config.EMAIL_TRANSPORT === "console";
    // The same for every email address (a deactivated account's included),
    // so the answer says nothing about the account behind it. A number that
    // is not an account's confirmed number is refused above instead.
    return {
      message: "Verification OTP sent successfully.",
      codeExpiresInSeconds: config.OTP_TTL_MINUTES * 60,
      channel,
      ...(loggedToConsole ? { loggedToConsole: true } : {}),
    };
  }

  async function sendPhoneVerification(
    request: FastifyRequest<{ Body: PhoneVerificationSendRequest }>,
  ): Promise<OtpSendResponse> {
    const channel = await authService.sendPhoneVerificationOtp(
      request.user!.id,
      request.body.phoneNo,
      request.ip,
    );
    return {
      message: "Mobile verification OTP sent successfully.",
      codeExpiresInSeconds: config.OTP_TTL_MINUTES * 60,
      channel,
    };
  }

  async function phoneCodeStatus(
    request: FastifyRequest<{ Querystring: PhoneCodeStatusQuery }>,
  ): Promise<PhoneCodeStatusResponse> {
    const latest = await authService.phoneCodeStatus(
      request.user!.id,
      request.query.phoneNo,
    );
    if (!latest) return { status: "none", failure: null };
    const status =
      latest.status === "accepted" || latest.status === "received"
        ? "pending"
        : latest.status;
    return {
      status,
      failure:
        status !== "failed"
          ? null
          : latest.errorCode === "NOT_ON_WHATSAPP"
            ? "not_on_whatsapp"
            : "other",
    };
  }

  async function sendEmailVerification(
    request: FastifyRequest,
  ): Promise<{ message: string }> {
    await authService.sendEmailVerificationOtp(request.user!.id, request.ip);
    return { message: "Email verification OTP sent successfully." };
  }

  async function verifyPhoneNumber(
    request: FastifyRequest<{ Body: PhoneVerificationVerifyRequest }>,
  ): Promise<{ message: string }> {
    await authService.verifyPhoneNumber(
      request.user!.id,
      request.body.phoneNo,
      request.body.code,
      request.body.agreesToWhatsAppOffers,
    );
    return { message: "Mobile number verified successfully." };
  }

  async function verifyEmail(
    request: FastifyRequest<{ Body: EmailVerificationVerifyRequest }>,
  ): Promise<{ message: string }> {
    await authService.verifyEmail(request.user!.id, request.body.code);
    return { message: "Email address verified successfully." };
  }

  return {
    send,
    sendPhoneVerification,
    phoneCodeStatus,
    verifyPhoneNumber,
    sendEmailVerification,
    verifyEmail,
  };
}

export type OtpController = ReturnType<typeof createOtpController>;
