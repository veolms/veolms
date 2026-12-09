/**
 * The academy's notices chat ("ProCodrr"): a private, read-only chat every
 * person can get account notices in, such as a TA account's sign-in codes.
 *
 * Chat writes the messages (chat/notices); other modules only ask for one
 * through this hand-off, so they need neither chat's runtime nor the
 * Fastify app. Chat registers its sender when its routes load, once per
 * database (one per app).
 */
export interface NoticesSender {
  /** Writes a notice into the person's notices chat (opened if needed). */
  send(userId: string, body: string): Promise<{ roomId: string; seq: number }>;
  /** Replaces an earlier notice's text ("Code used"). */
  edit(roomId: string, seq: number, body: string): Promise<void>;
}

/** Keyed by the app's database handle (any executor object of it). */
const senders = new WeakMap<object, NoticesSender>();
/** One app per process in production: a handle chat never saw still finds it. */
let lastRegistered: NoticesSender | null = null;

export function registerNoticesSender(
  database: object,
  sender: NoticesSender,
): void {
  senders.set(database, sender);
  lastRegistered = sender;
}

/** Null until chat has loaded (or in a test without chat). */
export function findNoticesSender(database: object): NoticesSender | null {
  return senders.get(database) ?? lastRegistered;
}
