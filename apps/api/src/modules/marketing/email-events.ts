/**
 * What happens to a marketing email after it left: delivered, opened,
 * clicked, bounced, marked as spam, unsubscribed. Every report is saved with
 * the others that came in the same moment, never one by one.
 */
import {
  withLocalCommit,
  type Database,
  type DatabaseExecutor,
} from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";

import { sharedBatchWriter, type BatchWriter } from "../../lib/batch-writer.ts";
import { addEmailSuppressions } from "../notifications/email-suppressions.repository.ts";
import type { RecipientRef } from "./marketing.repository.ts";

export type EmailEvent = { ref: RecipientRef; at: Date } & (
  | { kind: "open" | "click" | "delivered" }
  /** `by`: whose link it was, their account id or their address. */
  | { kind: "unsubscribe"; by: string }
  | {
      kind: "bounce";
      /** Never deliverable: the address is not mailed again. */
      hard: boolean;
      address: string;
      detail: string | null;
    }
  | { kind: "complaint"; address: string }
  | { kind: "rejected"; detail: string }
);

/** Everything a batch says about one recipient. */
interface Change {
  id: string;
  opened_at: Date | null;
  clicked_at: Date | null;
  unsubscribed_at: Date | null;
  unsubscribed_by: string | null;
  delivered_at: Date | null;
  bounced_at: Date | null;
  bounce_type: "hard" | "soft" | null;
  complained_at: Date | null;
  rejected: boolean;
  detail: string | null;
}

/** Links from before recipients had ids name an email and a person. */
async function idsOfOldLinks(
  database: DatabaseExecutor,
  events: readonly EmailEvent[],
): Promise<Map<string, string>> {
  const refs = events.flatMap(({ ref }) => ("emailId" in ref ? [ref] : []));
  if (!refs.length) return new Map();
  const found = await sql<{ id: string; email_id: string; user_id: string }>`
    select r.id, r.email_id, r.user_id
    from unnest(
      ${sql.val(refs.map((ref) => ref.emailId))}::uuid[],
      ${sql.val(refs.map((ref) => ref.userId))}::uuid[]
    ) as e(email_id, user_id)
    join marketing_email_recipients r
      on r.email_id = e.email_id and r.user_id = e.user_id and r.order_id is null
  `.execute(database);
  return new Map(
    found.rows.map((row) => [`${row.email_id}:${row.user_id}`, row.id]),
  );
}

const earliest = (current: Date | null, at: Date) =>
  current && current <= at ? current : at;

export function mergeEmailEvents(
  events: readonly EmailEvent[],
  oldLinks: ReadonlyMap<string, string> = new Map(),
): Change[] {
  const changes = new Map<string, Change>();
  for (const event of events) {
    const { ref, at } = event;
    const id =
      "recipientId" in ref
        ? ref.recipientId
        : oldLinks.get(`${ref.emailId}:${ref.userId}`);
    if (!id) continue;
    const change = changes.get(id) ?? {
      id,
      opened_at: null,
      clicked_at: null,
      unsubscribed_at: null,
      unsubscribed_by: null,
      delivered_at: null,
      bounced_at: null,
      bounce_type: null,
      complained_at: null,
      rejected: false,
      detail: null,
    };
    changes.set(id, change);
    switch (event.kind) {
      case "click":
        change.clicked_at = earliest(change.clicked_at, at);
        // Reading it is how they got to the link.
        change.opened_at = earliest(change.opened_at, at);
        break;
      case "open":
        change.opened_at = earliest(change.opened_at, at);
        break;
      case "delivered":
        change.delivered_at = earliest(change.delivered_at, at);
        break;
      case "unsubscribe":
        change.unsubscribed_at = earliest(change.unsubscribed_at, at);
        change.unsubscribed_by = event.by;
        break;
      case "bounce":
        change.bounced_at = earliest(change.bounced_at, at);
        if (change.bounce_type !== "hard") {
          change.bounce_type = event.hard ? "hard" : "soft";
          change.detail = event.detail;
        }
        break;
      case "complaint":
        change.complained_at = earliest(change.complained_at, at);
        break;
      case "rejected":
        change.rejected = true;
        change.detail = event.detail;
        break;
    }
  }
  return [...changes.values()];
}

async function applyChanges(
  database: DatabaseExecutor,
  changes: readonly Change[],
): Promise<void> {
  const column = <K extends keyof Change>(key: K) =>
    sql.val(changes.map((change) => change[key]));
  await sql`
    with e as (
      select * from unnest(
        ${column("id")}::uuid[],
        ${column("opened_at")}::timestamptz[],
        ${column("clicked_at")}::timestamptz[],
        ${column("unsubscribed_at")}::timestamptz[],
        ${column("unsubscribed_by")}::text[],
        ${column("delivered_at")}::timestamptz[],
        ${column("bounced_at")}::timestamptz[],
        ${column("bounce_type")}::text[],
        ${column("complained_at")}::timestamptz[],
        ${column("rejected")}::boolean[],
        ${column("detail")}::text[]
      ) as e(id, opened_at, clicked_at, unsubscribed_at, unsubscribed_by,
        delivered_at, bounced_at, bounce_type, complained_at, rejected, detail)
    ), held as (
      -- Always in the same order, so two servers never wait for each other.
      select id from marketing_email_recipients
      where id in (select id from e) order by id for update
    )
    update marketing_email_recipients r set
      opened_at = coalesce(r.opened_at, e.opened_at),
      clicked_at = coalesce(r.clicked_at, e.clicked_at),
      unsubscribed_at = coalesce(r.unsubscribed_at, case
        when e.unsubscribed_by = coalesce(r.user_id::text, r.email)
          then e.unsubscribed_at end),
      delivered_at = coalesce(r.delivered_at, e.delivered_at),
      bounced_at = coalesce(r.bounced_at, e.bounced_at),
      bounce_type = case
        when 'hard' in (r.bounce_type, e.bounce_type) then 'hard'
        else coalesce(r.bounce_type, e.bounce_type) end,
      complained_at = coalesce(r.complained_at, e.complained_at),
      status = case
        when e.rejected then 'failed'
        -- It went out, but the server stopped before it could note that.
        when r.status = 'pending' and coalesce(e.delivered_at, e.bounced_at,
          e.complained_at) is not null then 'sent'
        else r.status end,
      sent_at = coalesce(r.sent_at, case when not e.rejected
        then coalesce(e.delivered_at, e.bounced_at, e.complained_at) end),
      last_error = coalesce(left(e.detail, 500), r.last_error)
    from e join held on held.id = e.id
    where r.id = e.id and (
      e.rejected
      or (e.opened_at is not null and r.opened_at is null)
      or (e.clicked_at is not null and r.clicked_at is null)
      or (e.unsubscribed_at is not null and r.unsubscribed_at is null)
      or (e.delivered_at is not null and r.delivered_at is null)
      or (e.bounced_at is not null
        and (r.bounced_at is null or e.bounce_type = 'hard'))
      or (e.complained_at is not null and r.complained_at is null)
    )
  `.execute(database);
}

/**
 * Stops a send that hurts the academy's name with mail providers, before it
 * also stops sign-in codes from arriving. Amazon asks for under 2 % bounced;
 * Gmail for under 0.3 % marked as spam.
 */
async function pauseHarmfulSends(
  database: DatabaseExecutor,
  recipientIds: readonly string[],
): Promise<{ id: string; pause_reason: string }[]> {
  const paused = await sql<{ id: string; pause_reason: string }>`
    update marketing_emails m
    set status = 'paused', updated_at = now(),
      pause_reason = case when n.complained >= 3 and n.complained > n.sent * 0.003
        then 'Too many people marked this email as spam.'
        else 'Too many addresses did not accept this email.' end
    from (
      select r.email_id,
        count(*) filter (where r.status = 'sent') as sent,
        count(*) filter (where r.bounce_type = 'hard') as bounced,
        count(r.complained_at) as complained
      from marketing_email_recipients r
      where r.email_id in (
        select x.email_id from marketing_email_recipients x
        where x.id = any(${sql.val(recipientIds)}::uuid[])
      )
      group by r.email_id
    ) n
    where m.id = n.email_id and m.kind = 'broadcast' and m.status = 'sending'
      and ((n.bounced >= 10 and n.bounced > n.sent * 0.05)
        or (n.complained >= 3 and n.complained > n.sent * 0.003))
    returning m.id, m.pause_reason
  `.execute(database);
  return paused.rows;
}

export async function applyEmailEvents(
  database: Kysely<Database>,
  events: readonly EmailEvent[],
  logger?: Pick<FastifyBaseLogger, "warn">,
): Promise<void> {
  // An open or a click may be lost with a failing database server; what a
  // provider or a person told us may not.
  const minor = events.every(({ kind }) => kind === "open" || kind === "click");
  const run = async (executor: DatabaseExecutor) => {
    const changes = mergeEmailEvents(
      events,
      await idsOfOldLinks(executor, events),
    );
    if (changes.length) await applyChanges(executor, changes);
    await addEmailSuppressions(
      executor,
      events.flatMap((event) => {
        const source = "webhook:ses";
        if (event.kind === "complaint") {
          return [
            {
              email: event.address,
              reason: "complaint" as const,
              source,
              detail: null,
            },
          ];
        }
        return event.kind === "bounce" && event.hard
          ? [
              {
                email: event.address,
                reason: "hard_bounce" as const,
                source,
                detail: event.detail,
              },
            ]
          : [];
      }),
    );
    const harmed = changes.filter(
      (change) => change.bounce_type === "hard" || change.complained_at,
    );
    if (!harmed.length) return;
    for (const email of await pauseHarmfulSends(
      executor,
      harmed.map((change) => change.id),
    )) {
      logger?.warn(
        { emailId: email.id, reason: email.pause_reason },
        "Marketing email paused",
      );
    }
  };
  if (minor) await withLocalCommit(database, run);
  else await database.transaction().execute(run);
}

/** The app's one writer of these. */
export function emailEventWriter(
  app: Parameters<typeof sharedBatchWriter>[0],
  database: Kysely<Database>,
): BatchWriter<EmailEvent> {
  return sharedBatchWriter<EmailEvent>(app, database, {
    name: "marketing-email-events",
    write: (events) => applyEmailEvents(database, events, app.log),
    logger: app.log,
  });
}
