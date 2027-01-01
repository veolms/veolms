import type { WhatsAppOffers } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import * as whatsappRepository from "./whatsapp.repository.ts";

/**
 * A learner's own choice about offers on WhatsApp, kept for their verified
 * mobile number.
 */
export function createWhatsAppOffersService(database: Kysely<Database>) {
  async function get(userId: string): Promise<WhatsAppOffers> {
    const consent = await whatsappRepository.findOffersConsent(
      database,
      userId,
    );
    return { agreed: consent?.agreed ?? false };
  }

  async function set(userId: string, agreed: boolean): Promise<WhatsAppOffers> {
    const consent = await whatsappRepository.findOffersConsent(
      database,
      userId,
    );
    if (!consent) {
      // Nothing to turn off without a number.
      if (!agreed) return { agreed: false };
      throw new AppError(
        409,
        "PHONE_NOT_VERIFIED",
        "Verify your mobile number first.",
      );
    }
    if (consent.agreed !== agreed) {
      await database
        .transaction()
        .execute((transaction) =>
          whatsappRepository.setMarketingConsents(transaction, [
            { phoneNo: consent.phoneNo, agreed, at: new Date() },
          ]),
        );
    }
    return { agreed };
  }

  return { get, set };
}
