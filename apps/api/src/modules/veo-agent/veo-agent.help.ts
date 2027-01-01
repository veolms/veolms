import type {
  VeoHelpAnswerText,
  VeoHelpAnswersResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";
import * as repo from "./veo-agent.help.repository.ts";
import { HOW_TO_STARTERS, plainWords } from "./veo-agent.replies.ts";

/** An approved answer that may fit a message. */
export type HelpOption = { id: string; live: VeoHelpAnswerText };
export type HelpLanguage = "en" | "hi" | "hinglish";

/** Shown to the admin at once, and to the AI beside one message. */
const LISTED = 200;
const OFFERED = 12;

const sameText = (a: VeoHelpAnswerText, b: VeoHelpAnswerText) =>
  a.question === b.question &&
  a.en === b.en &&
  a.hi === b.hi &&
  a.hinglish === b.hinglish;

/** Help answers: written and approved by admins, sent as they are. */
export function createVeoHelp(database: Kysely<Database>) {
  async function list(): Promise<VeoHelpAnswersResponse> {
    const rows = await repo.list(database, LISTED);
    return {
      answers: rows.map((row) => {
        const draft = row.draft as VeoHelpAnswerText;
        const live = row.live as VeoHelpAnswerText | null;
        return {
          id: row.id,
          draft,
          approved: live !== null,
          changed: live !== null && !sameText(draft, live),
          approvedBy: row.approver_name,
          approvedAt: row.approved_at?.toISOString() ?? null,
          version: row.version,
        };
      }),
    };
  }

  const orConflict = (saved: boolean) => {
    if (saved) return;
    throw httpError(
      409,
      "VEO_HELP_ANSWER_CHANGED",
      "Someone changed this answer just now. Read it again first.",
    );
  };

  return {
    list,

    async create(userId: string, draft: VeoHelpAnswerText) {
      await repo.insert(database, userId, [draft]);
      return await list();
    },

    /** The answers Veo used to have built in, as drafts to read first. */
    async addStarters(userId: string, origin: string) {
      const { answers } = await list();
      const known = new Set(answers.map((one) => one.draft.question));
      const missing = HOW_TO_STARTERS(origin).filter(
        (one) => !known.has(one.question),
      );
      if (missing.length > 0) await repo.insert(database, userId, missing);
      return await list();
    },

    async save(id: string, version: number, draft: VeoHelpAnswerText) {
      orConflict(await repo.saveDraft(database, id, version, draft));
      return await list();
    },

    async approve(userId: string, id: string, version: number) {
      orConflict(await repo.approve(database, id, version, userId));
      return await list();
    },

    async withdraw(id: string) {
      orConflict(await repo.withdraw(database, id));
      return await list();
    },

    async remove(id: string) {
      await repo.remove(database, id);
      return await list();
    },

    optionsFor: (words: string): Promise<HelpOption[]> =>
      repo.findLive(database, words.slice(0, 500), OFFERED),
  };
}

export type VeoHelp = ReturnType<typeof createVeoHelp>;

/** What is said around an answer, which is never changed itself. */
const AROUND: Record<
  HelpLanguage,
  { ask: string; solved: string; stuck: string }
> = {
  en: {
    ask: "Did this solve it?",
    solved: "Yes, solved",
    stuck: "No, still stuck",
  },
  hi: {
    ask: "क्या इससे आपकी समस्या हल हुई?",
    solved: "हाँ, हल हो गई",
    stuck: "नहीं, अभी भी अटका है",
  },
  hinglish: {
    ask: "Kya isse aapki problem solve hui?",
    solved: "Haan, ho gayi",
    stuck: "Nahi, abhi bhi atka hai",
  },
};

export const helpQuestion = (language: HelpLanguage) => ({
  text: AROUND[language].ask,
  options: [
    { id: "solved", label: AROUND[language].solved, hint: null },
    { id: "stuck", label: AROUND[language].stuck, hint: null },
  ],
});

/** The answer in the person's language, else in English. */
export function inLanguage(
  { live }: HelpOption,
  language: HelpLanguage,
): { body: string; language: HelpLanguage } {
  const body = live[language];
  return body ? { body, language } : { body: live.en, language: "en" };
}

const SOLVED = new Set([
  ...["yes", "yes solved", "yes it did", "yep", "yeah", "solved", "it worked"],
  ...["worked", "yes it worked", "fixed", "yes thanks", "yes thank you"],
  ...["haan", "han", "haa", "ho gaya", "ho gayi", "haan ho gaya"],
  ...["हाँ", "हां", "हो गया", "हो गई", "हाँ हो गया"],
]);
const STUCK = new Set([
  ...[
    "no",
    "nope",
    "no it didn t",
    "it didn t",
    "didn t work",
    "no it did not",
  ],
  ...["it didn t work", "did not work", "not working", "still stuck"],
  ...["no still stuck", "didn t help", "it didn t help", "did not help"],
  ...["nahi", "nahin", "nahi hua", "nahi hui", "नहीं", "नहीं हुआ", "नहीं हुई"],
]);

/** A plain yes or no to "Did this solve it?"; null for anything else. */
export function solvedAnswer(words: string): "solved" | "stuck" | null {
  const plain = plainWords(words);
  // "no, it didn't work": the first word only says it once more.
  const rest = plain.replace(/^(?:yes|no|haan|nahi) /, "");
  if (SOLVED.has(plain)) return "solved";
  if (STUCK.has(plain) || STUCK.has(rest)) return "stuck";
  return !/^(?:no|nahi) /.test(plain) && SOLVED.has(rest) ? "solved" : null;
}

/** What was asked and answered, for the team when it did not help. */
export const helpTranscript = (
  asked: string,
  answered: string,
  more = "That did not solve it.",
) => `${asked}\n\nVeo answered:\n${answered}\n\n${more}`;
