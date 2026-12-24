/**
 * Words not yet with the server, kept on this device so a reload doesn't lose
 * them: one list per account, in the autosync storage typed drafts use.
 */
import {
  readAutosyncDraft,
  removeAutosyncDraft,
  saveAutosyncDraft,
} from "../../lib/autosync";

export interface OutgoingWhatsAppMessage {
  clientId: string;
  text: string;
  at: string;
  /** Set when it did not go: why. */
  error?: string;
}

export type KeptWhatsAppMessage = OutgoingWhatsAppMessage & { chatId: string };

// "device~" marks what the autosync storage deletes after 7 days.
const keyOf = (userId: string) => ({
  entity: "whatsapp-chat",
  entityId: "outbox",
  scope: `device~outbox~${userId}`,
});

export async function readKeptMessages(
  userId: string,
): Promise<KeptWhatsAppMessage[]> {
  const kept = await readAutosyncDraft<KeptWhatsAppMessage[]>(keyOf(userId));
  return Array.isArray(kept?.value) ? kept.value : [];
}

let writing: Promise<unknown> = Promise.resolve();

/** Changes the list as it is now, which another tab may have added to. */
export function changeKeptMessages(
  userId: string,
  change: (items: KeptWhatsAppMessage[]) => KeptWhatsAppMessage[],
) {
  writing = writing.then(async () => {
    const next = change(await readKeptMessages(userId));
    if (next.length) saveAutosyncDraft(keyOf(userId), next);
    else removeAutosyncDraft(keyOf(userId));
  });
}
