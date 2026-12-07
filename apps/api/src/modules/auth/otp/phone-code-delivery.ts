import {
  type AppServices,
  otpVerificationSms,
  type WhatsAppErrorCode,
} from "@veolms/services";

import { config } from "../../../config.ts";
import type { WhatsAppService } from "../../whatsapp/index.ts";

/**
 * Where a phone verification code goes, chosen from the number's country
 * code (not the visitor's location: an Indian learner abroad still has a
 * +91 number):
 *
 * - India (+91): SMS through MSG91, as before. If SMS fails, WhatsApp.
 * - Any other country: WhatsApp, with Meta's authentication template.
 * - WhatsApp switched off (WHATSAPP_OTP_ENABLED): SMS only, as before.
 * - WHATSAPP_OTP_FOR_ALL_COUNTRIES: India gets WhatsApp too, no SMS.
 *
 * SMS_ALLOWED_COUNTRY_CODES limits the SMS route only;
 * WHATSAPP_BLOCKED_COUNTRY_CODES limits the WhatsApp route.
 */
export type PhoneCodeChannel = "sms" | "whatsapp";

export interface PhoneCodeRouting {
  whatsappEnabled: boolean;
  /** Empty: SMS may go to every country. */
  smsAllowedCountryCodes: readonly string[];
  whatsappBlockedCountryCodes: readonly string[];
  /** Countries whose numbers get SMS first. */
  smsFirstCountryCodes: readonly string[];
}

/** India gets SMS first: it is cheaper there and every phone has it. */
export const SMS_FIRST_COUNTRY_CODES = ["+91"] as const;

export function routingFromConfig(): PhoneCodeRouting {
  return {
    whatsappEnabled: config.WHATSAPP_OTP_ENABLED,
    smsAllowedCountryCodes: config.SMS_ALLOWED_COUNTRY_CODES,
    whatsappBlockedCountryCodes: config.WHATSAPP_BLOCKED_COUNTRY_CODES,
    // WHATSAPP_OTP_FOR_ALL_COUNTRIES: India gets WhatsApp like everyone.
    smsFirstCountryCodes: config.WHATSAPP_OTP_FOR_ALL_COUNTRIES
      ? []
      : SMS_FIRST_COUNTRY_CODES,
  };
}

const inCountries = (phoneNo: string, codes: readonly string[]) =>
  codes.some((code) => phoneNo.startsWith(code));

/** The channels to try, in order. Empty: no code can go to this number. */
export function phoneCodeChannels(
  phoneNo: string,
  routing: PhoneCodeRouting,
): PhoneCodeChannel[] {
  const smsAllowed =
    routing.smsAllowedCountryCodes.length === 0 ||
    inCountries(phoneNo, routing.smsAllowedCountryCodes);
  const whatsappAllowed =
    routing.whatsappEnabled &&
    !inCountries(phoneNo, routing.whatsappBlockedCountryCodes);

  if (inCountries(phoneNo, routing.smsFirstCountryCodes)) {
    return [
      ...(smsAllowed ? (["sms"] as const) : []),
      ...(whatsappAllowed ? (["whatsapp"] as const) : []),
    ];
  }
  if (whatsappAllowed) return ["whatsapp"];
  return smsAllowed ? ["sms"] : [];
}

export interface PhoneCodeRecipient {
  phoneNo: string;
  userId?: string | null | undefined;
  /** The OTP purpose, kept in the WhatsApp message log. */
  purpose: string;
}

export interface PhoneCodeMessage {
  code: string;
  academyName: string;
  expiresInMinutes: number;
}

export type PhoneCodeDeliveryResult =
  | { status: "delivered"; channel: PhoneCodeChannel }
  | {
      status: "failed";
      /** The last channel tried, or null when there was none. */
      channel: PhoneCodeChannel | null;
      /** Set when WhatsApp was the last channel tried. */
      whatsappError?: WhatsAppErrorCode | undefined;
    };

export interface PhoneCodeDeliveryOptions {
  services: Pick<AppServices, "sms">;
  /** Sends and logs WhatsApp codes; without it every code goes by SMS. */
  whatsapp?: Pick<WhatsAppService, "sendVerificationCode"> | undefined;
  /** Read from config each time when not given. */
  routing?: (() => PhoneCodeRouting) | undefined;
}

export function createPhoneCodeDelivery({
  services,
  whatsapp,
  routing = routingFromConfig,
}: PhoneCodeDeliveryOptions) {
  function channelsFor(phoneNo: string): PhoneCodeChannel[] {
    const channels = phoneCodeChannels(phoneNo, routing());
    return whatsapp
      ? channels
      : channels.filter((channel) => channel !== "whatsapp");
  }

  async function deliver(
    recipient: PhoneCodeRecipient,
    message: PhoneCodeMessage,
  ): Promise<PhoneCodeDeliveryResult> {
    let failure: PhoneCodeDeliveryResult = { status: "failed", channel: null };
    for (const channel of channelsFor(recipient.phoneNo)) {
      if (channel === "sms") {
        const result = await services.sms.send(
          recipient.phoneNo,
          otpVerificationSms(message),
        );
        // "logged" (console transport) counts as delivered for local dev.
        if (result.status !== "failed") return { status: "delivered", channel };
        failure = { status: "failed", channel };
        continue;
      }
      const result = await whatsapp!.sendVerificationCode({
        phoneNo: recipient.phoneNo,
        userId: recipient.userId,
        purpose: recipient.purpose,
        code: message.code,
      });
      // "logged" (console mode) counts as delivered for local dev.
      if (result.status !== "failed") return { status: "delivered", channel };
      failure = { status: "failed", channel, whatsappError: result.code };
    }
    return failure;
  }

  return {
    /** The channels a code to this number would try, in order. */
    channelsFor,
    deliver,
  };
}

export type PhoneCodeDelivery = ReturnType<typeof createPhoneCodeDelivery>;
