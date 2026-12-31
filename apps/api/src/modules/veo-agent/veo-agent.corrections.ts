import {
  VEO_EXAMPLE_MAX,
  type SupportTicketCategory,
  type SupportTicketKind,
  type VeoCorrection,
  type VeoCorrectionsResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";
import * as repo from "./veo-agent.corrections.repository.ts";
import { redact } from "./veo-agent.redact.ts";
import { withoutNames } from "./veo-agent.reply-drafts.ts";

/** Words the team sorted before, shown to the AI beside a new message. */
export interface CategoryExample {
  text: string;
  kind: SupportTicketKind;
  category: SupportTicketCategory;
}

/** Shown to the admin at once. */
const LISTED = { pending: 50, approved: 200 } as const;
const SHOWN = 3;
/** How much of an example must be in the words. To be tuned on real ones. */
const ALIKE = 0.4;

const PLACEHOLDER = /\[(?:EMAIL|PHONE|PAYMENT|CODE)\]/g;
const LINK_OR_HANDLE = /https?:|www\.|(?<!\S)@\w/i;

const oneLine = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cf}]/gu, (mark) =>
      // Hindi is written with joiners.
      mark === "\u200C" || mark === "\u200D" ? mark : " ",
    )
    .replace(/\s+/g, " ")
    .trim();

const namesOf = (row: repo.CorrectionRow) =>
  [
    row.learner_name,
    row.changer_name,
    row.old_owner_name,
    row.new_owner_name,
    row.learner_username,
    row.changer_username,
    row.old_owner_username,
    row.new_owner_username,
  ].filter((name) => name !== null);

/** The ticket's title to start from, without what is personal in it. */
const suggestion = (row: repo.CorrectionRow) =>
  [...oneLine(withoutNames(redact(row.title), namesOf(row)))]
    .slice(0, VEO_EXAMPLE_MAX)
    .join("")
    .trim();

const describe = (row: repo.CorrectionRow): VeoCorrection => ({
  id: row.id,
  ticket: {
    id: row.ticket_id,
    number: Number(row.number),
    title: row.title,
    kind: row.kind,
  },
  changedAt: row.changed_at.toISOString(),
  changedBy: row.changer_name,
  oldCategory: row.old_category,
  newCategory: row.new_category,
  owner:
    row.old_owner_name &&
    row.new_owner_name &&
    row.old_owner_id !== row.new_owner_id
      ? { from: row.old_owner_name, to: row.new_owner_name }
      : null,
  example: row.example_text ?? suggestion(row),
  version: row.version,
});

/**
 * What the team changed on the agent's tickets. An admin approves the ones
 * worth learning from, as a short sentence without anything personal. They
 * teach a category, never a person: owners are set under Areas.
 */
export function createVeoCorrections(database: Kysely<Database>) {
  async function list(): Promise<VeoCorrectionsResponse> {
    const [waiting, waitingTotal, approved] = await Promise.all([
      repo.list(database, "pending", LISTED.pending),
      repo.countWaiting(database),
      repo.list(database, "approved", LISTED.approved),
    ]);
    return {
      waiting: waiting.map(describe),
      waitingTotal,
      approved: approved.map(describe),
    };
  }

  const orConflict = (saved: boolean) => {
    if (saved) return;
    throw httpError(
      409,
      "VEO_CORRECTION_CHANGED",
      "This has just changed. Look at it again first.",
    );
  };

  /** Refuses an example that says who or how to reach them. */
  function assertAnonymous(example: string, names: readonly string[]) {
    const own = example.replace(PLACEHOLDER, " ");
    if (
      LINK_OR_HANDLE.test(own) ||
      // `match`: a shared pattern with `g` remembers where it was.
      redact(own).match(PLACEHOLDER) ||
      withoutNames(own, names) !== own
    ) {
      throw httpError(
        400,
        "VEO_EXAMPLE_PERSONAL",
        "Take out names, links, emails, phone numbers and codes first.",
      );
    }
  }

  return {
    list,

    async approve(
      userId: string,
      id: string,
      version: number,
      wanted: string,
    ): Promise<VeoCorrectionsResponse> {
      const row = await repo.find(database, id);
      if (!row) throw httpError(404, "NOT_FOUND", "This is no longer here.");
      const example = oneLine(wanted);
      if (example.length < 3) {
        throw httpError(400, "VEO_EXAMPLE_EMPTY", "Write an example first.");
      }
      assertAnonymous(example, namesOf(row));
      orConflict(
        await database.transaction().execute(async (trx) => {
          const ticket = await repo.holdTicket(trx, id);
          if (ticket?.category !== row.new_category) return false;
          // All of them can be seen on the page, and taken back there.
          if ((await repo.countApproved(trx)) >= LISTED.approved) {
            throw httpError(
              409,
              "VEO_EXAMPLES_FULL",
              `Veo has ${LISTED.approved} examples already. Stop using one first.`,
            );
          }
          return await repo.review(trx, id, version, "pending", "approved", {
            userId,
            example,
          });
        }),
      );
      return await list();
    },

    async reject(userId: string, id: string, version: number) {
      orConflict(
        await repo.review(database, id, version, "pending", "rejected", {
          userId,
        }),
      );
      return await list();
    },

    /** Not used as an example any more. */
    async withdraw(userId: string, id: string, version: number) {
      orConflict(
        await repo.review(database, id, version, "approved", "withdrawn", {
          userId,
        }),
      );
      return await list();
    },

    async examplesFor(words: string): Promise<CategoryExample[]> {
      const found = await repo.findExamples(database, words.slice(0, 500), {
        alike: ALIKE,
        limit: SHOWN * 4,
      });
      const said = new Set<string>();
      return found
        .filter(({ text }) => {
          const plain = text.toLowerCase();
          return !said.has(plain) && said.add(plain);
        })
        .slice(0, SHOWN);
    },
  };
}

export type VeoCorrections = ReturnType<typeof createVeoCorrections>;
