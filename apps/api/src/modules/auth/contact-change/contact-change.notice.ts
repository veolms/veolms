import type { AcademyBrandResponse } from "@veolms/contracts";
import {
  contactChangedEmail,
  type AppServices,
  type ContactChangedKind,
} from "@veolms/services";

import {
  maskEmail,
  maskPhone,
  type ContactChannel,
} from "./contact-change.rules.ts";

export interface ContactNotice {
  /** The account's email before the change. */
  account: { id: string; email: string | null; email_verified_at: Date | null };
  channel: ContactChannel;
  /** Null when the number was removed. */
  newValue: string | null;
  kind: ContactChangedKind;
  /** Whether the account's (other) sessions were ended with the change. */
  signedOut: boolean;
}

export type SendContactNotice = (notice: ContactNotice) => Promise<void>;

export function maskContact(channel: ContactChannel, value: string): string {
  return channel === "email" ? maskEmail(value) : maskPhone(value);
}

/**
 * Tells the account's confirmed email address (the old one, when the email
 * changed) that a way to sign in to the account was changed or added. Sent
 * only once the change has committed, and best effort: the change stands
 * whether or not the message goes out.
 */
export function createContactNotices({
  services,
  getAcademyBrand,
  log,
}: {
  services: Pick<AppServices, "email">;
  getAcademyBrand: () => Promise<AcademyBrandResponse>;
  log?: { error(details: object, message: string): void };
}): SendContactNotice {
  return async ({ account, channel, newValue, kind, signedOut }) => {
    if (!account.email || !account.email_verified_at) return;
    try {
      const brand = await getAcademyBrand();
      await services.email.send(
        account.email,
        contactChangedEmail({
          academyName: brand.name,
          logoUrl: brand.logoUrl,
          channel,
          newValueMasked:
            newValue === null ? null : maskContact(channel, newValue),
          kind,
          signedOut,
        }),
      );
    } catch (err) {
      log?.error(
        { err, userId: account.id, channel },
        "the contact change notice could not be sent",
      );
    }
  };
}
