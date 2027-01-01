import type { DatabaseExecutor } from "@veolms/database";
import { WHATSAPP_OPT_OUT_PAYLOAD } from "@veolms/services";

import { config } from "../../config.ts";
import * as whatsappRepository from "./whatsapp.repository.ts";
import type { MarketingConsent } from "./whatsapp.repository.ts";
import {
  isOptInText,
  isOptOutText,
  readPreferences,
  readWebhookPayload,
  saidWords,
  type WebhookIncomingMessage,
  type WebhookPreference,
  type WebhookStatus,
} from "./whatsapp.webhook-payload.ts";

/** Meta: the person turned marketing messages off. */
const MARKETING_OPTED_OUT = 131050;

export interface ChoiceNews {
  statuses: readonly WebhookStatus[];
  messages: readonly WebhookIncomingMessage[];
  preferences: readonly WebhookPreference[];
}

/** Who wants no more offers, and who wants them again; saves nothing. */
export async function readChoices(
  executor: DatabaseExecutor,
  { statuses, messages, preferences }: ChoiceNews,
) {
  const refused = statuses.filter(
    (status) => status.errorMetaCode === MARKETING_OPTED_OUT,
  );
  const phones = await whatsappRepository.findMessagePhones(
    executor,
    refused.map((status) => status.waMessageId),
  );
  const stops = [
    ...refused.flatMap((status) => {
      const phoneNo = phones.get(status.waMessageId) ?? status.phoneNo;
      return phoneNo ? [{ phoneNo, at: status.at }] : [];
    }),
    ...messages.filter(
      (message) =>
        message.buttonPayload === WHATSAPP_OPT_OUT_PAYLOAD ||
        isOptOutText(saidWords(message)),
    ),
    ...preferences.filter((preference) => preference.value === "stop"),
  ].map(({ phoneNo, at }) => ({ phoneNo, at, agreed: false }));
  const starts = messages
    .filter((message) => isOptInText(saidWords(message)))
    .map(({ phoneNo, at }) => ({ phoneNo, at, agreed: true }));

  const decided = new Map<string, MarketingConsent>();
  const decide = (choice: MarketingConsent) => {
    const known = decided.get(choice.phoneNo);
    if (!known || known.at <= choice.at) decided.set(choice.phoneNo, choice);
  };
  stops.forEach(decide);
  starts.forEach(decide);
  // Turning offers back on in WhatsApp only undoes a stop: it is not a
  // person's first yes.
  const resumed: { phoneNo: string; at: Date }[] = [];
  for (const { phoneNo, at, value } of preferences) {
    if (value !== "resume") continue;
    if (decided.get(phoneNo)?.agreed === false) {
      decide({ phoneNo, at, agreed: true });
    } else {
      resumed.push({ phoneNo, at });
    }
  }
  return { stops, decided: [...decided.values()], resumed };
}

/**
 * What one person chose in deliveries that still wait to be processed, or
 * that never could be, before these are erased. One may be old: what the
 * person chose since stays.
 */
export async function settleWaitingChoices(
  trx: DatabaseExecutor,
  payloads: readonly unknown[],
  phoneNo: string,
): Promise<void> {
  const ownNumber = config.WHATSAPP_PHONE_NUMBER_ID;
  const ours = <T extends { phoneNumberId: string | null }>(items: T[]) =>
    items.filter((item) => !ownNumber || item.phoneNumberId === ownNumber);
  const theirs = <T extends { phoneNo?: string | undefined }>(items: T[]) =>
    items.filter((item) => item.phoneNo === phoneNo);
  const changes = ours(payloads.flatMap(readWebhookPayload));
  const { decided, resumed } = await readChoices(trx, {
    statuses: theirs(changes.flatMap((change) => change.statuses)),
    messages: theirs(changes.flatMap((change) => change.messages)),
    preferences: theirs(ours(payloads.flatMap(readPreferences))),
  });
  const last = await whatsappRepository.lastChoiceAt(trx, phoneNo);
  // Meta gives whole seconds.
  const since = last ? Math.floor(last.getTime() / 1000) * 1000 : 0;
  await whatsappRepository.setMarketingConsents(
    trx,
    decided.filter((one) => one.phoneNo === phoneNo && +one.at >= since),
  );
  await whatsappRepository.resumeMarketing(trx, resumed);
}
