import { learningThreadSchema, type CodingFile } from "@veolms/contracts";
import type { CheckResult } from "@veolms/code-checker";

import { ApiError, WrongAccountError, type Api } from "./api.ts";
import { checkRow } from "./check-rows.ts";
import { lessonSitePath } from "./panel.ts";

const LIMIT = 20000;
const CUT = "(The rest of the code was cut to fit.)";
const LANG: Record<string, string> = {
  js: "js",
  mjs: "js",
  cjs: "js",
  ts: "ts",
};

function fence(content: string, lang: string): string {
  const longest = Math.max(
    0,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}${lang}\n${content}\n${ticks}`;
}
const fenced = (file: CodingFile, content = file.content) =>
  `**${file.path}**\n${fence(content, LANG[file.path.split(".").pop()?.toLowerCase() ?? ""] ?? "")}`;

/** The failing check a question is about, as it was when the learner opened it. */
export interface AskAbout {
  labTitle: string;
  attempt: number;
  result: CheckResult;
  showHiddenInputs: boolean;
  files: CodingFile[];
}

/** The post: the learner's own words first, then the failing check, then their code if they left it in. */
export function askPost(
  about: AskAbout,
  text: string,
  code: boolean,
): { title: string; content: string } | { error: string } {
  const question = text.trim();
  if (!question) return { error: "Write your question first." };
  const { result } = about;
  // A hidden check gives its name only, as in the panel.
  const row = checkRow(result, about.showHiddenInputs);
  let content = [
    question,
    `My check **${result.name}** fails (try ${about.attempt}).`,
    ...(result.hidden && !about.showHiddenInputs
      ? ["It is a hidden check."]
      : [
          ...(row.sent ? [`It uses:\n${fence(row.sent, "js")}`] : []),
          ...(row.want === undefined
            ? row.reason
              ? [row.reason]
              : []
            : [
                `${row.word ?? "Should be"}:\n${fence(row.want, "js")}`,
                `I got:\n${fence(row.got ?? "nothing", "js")}`,
              ]),
        ]),
  ].join("\n\n");
  for (const file of code ? about.files : []) {
    const block = `\n\n${fenced(file)}`;
    if (content.length + block.length <= LIMIT) {
      content += block;
      continue;
    }
    // shortcut: a cut file keeps its start only, until its fence would need to grow past the budget.
    const room =
      LIMIT - content.length - `\n\n${fenced(file, "")}\n\n${CUT}`.length;
    if (room > 0) content += `\n\n${fenced(file, file.content.slice(0, room))}`;
    content += `\n\n${CUT}`;
    break;
  }
  return {
    title: `Help with ${about.labTitle}: ${result.name}`
      .replace(/\s+/g, " ")
      .slice(0, 200),
    content,
  };
}

export async function postQuestion(
  deps: { api: Pick<Api, "post" | "account"> },
  at: { site: string; courseId: string; lessonId: string; account: string },
  draft: { title: string; content: string },
): Promise<{ threadId: string } | { error: string } | undefined> {
  let result: { threadId: string } | { error: string };
  try {
    const thread = await deps.api.post(
      at.site,
      `/courses/${encodeURIComponent(at.courseId)}/lessons/${encodeURIComponent(at.lessonId)}/threads`,
      learningThreadSchema,
      {
        courseId: at.courseId,
        lessonId: at.lessonId,
        kind: "question",
        title: draft.title,
        content: draft.content,
        visibility: "public",
      },
      at.account,
    );
    result = { threadId: thread.id };
  } catch (error) {
    if (error instanceof WrongAccountError) return undefined;
    if (!(error instanceof ApiError)) throw error;
    result = {
      error:
        error.status === 0
          ? "Sending needs the internet. Your question is kept here."
          : (error.serverMessage ?? "Could not send your question. Try again."),
    };
  }
  // Someone else is signed in now: A's reply is not shown to them.
  return (await deps.api.account(at.site)) === at.account ? result : undefined;
}

export const SWITCHED = "You switched accounts. Your question was not sent.";
const SWITCHED_SENDING =
  "You switched accounts while sending. Look in the lesson's discussion before you send again.";

export interface AskEntry {
  /** Who was signed in when the draft was made: the question goes out as them only. */
  account: string;
  about: AskAbout;
  /** The learner's own words. */
  text: string;
  /** Their code goes along. */
  code: boolean;
  /** Back at the lab: the words wait until they ask again. */
  closed?: boolean;
  error?: string;
  posted?: { threadId: string };
  busy?: boolean;
}

/** Where "Open it" goes: the lesson's page with the new question highlighted, as the website's own link does. */
export function askThreadUrl(
  site: string,
  courseSlug: string,
  lessonSlug: string,
  threadId: string,
): string {
  return `${site}${lessonSitePath(courseSlug, lessonSlug)}?thread=${encodeURIComponent(threadId)}&focus=comment`;
}

/** "Ask the class": one question per account and lab, written on its own page, sent only on Post. */
export function createAskSession(deps: {
  api: Pick<Api, "post" | "account">;
  changed(): void;
}) {
  // Kept per account: another account never sees this one's draft, and it comes back on sign-in.
  const entries = new Map<string, AskEntry>();
  const key = (labKey: string, account: string) => `${account}\n${labKey}`;
  const set = (labKey: string, e: AskEntry) => {
    entries.set(key(labKey, e.account), e);
    deps.changed();
  };
  return {
    view: (labKey: string, account: string) =>
      entries.get(key(labKey, account)),
    /** Words of the same account that were not sent yet are kept; the check and the code are today's. */
    begin(labKey: string, account: string, about: AskAbout, error?: string) {
      const old = entries.get(key(labKey, account));
      // Still on its way: the page opens again as it was left.
      if (old?.busy) {
        old.closed = false;
        return deps.changed();
      }
      set(labKey, {
        account,
        about,
        text: old && !old.posted ? old.text : "",
        code: old?.code ?? true,
        ...(error && { error }),
      });
    },
    /** Typing, or the "Add my code" box: no redraw (the page is showing it). */
    edit(
      labKey: string,
      account: string,
      change: Partial<Pick<AskEntry, "text" | "code">>,
    ) {
      const e = entries.get(key(labKey, account));
      if (e && !e.posted && !e.busy) Object.assign(e, change);
    },
    /** Back to the lab, whoever wrote there: unsent words are kept, a sent question is done with. */
    close(labKey: string) {
      let shown = false;
      for (const [k, e] of entries) {
        if (e.closed || k !== key(labKey, e.account)) continue;
        shown = true;
        if (e.posted) entries.delete(k);
        else e.closed = true;
      }
      if (shown) deps.changed();
    },
    async post(
      labKey: string,
      account: string,
      at: { site: string; courseId: string; lessonId: string },
    ) {
      const e = entries.get(key(labKey, account));
      if (!e || e.busy || e.posted) return;
      const draft = askPost(e.about, e.text, e.code);
      if ("error" in draft) return set(labKey, { ...e, error: draft.error });
      // Busy before the first wait: a second press is ignored.
      const sending = { ...e, busy: true, error: undefined };
      entries.set(key(labKey, account), sending);
      if ((await deps.api.account(at.site)) !== account)
        return set(labKey, { ...e, busy: false, error: SWITCHED });
      deps.changed();
      const result = await postQuestion(
        { api: deps.api },
        { ...at, account },
        draft,
      );
      // Closed meanwhile: how it went is shown all the same.
      const done = { ...sending, busy: false, closed: false };
      set(
        labKey,
        !result
          ? { ...done, error: SWITCHED_SENDING }
          : "error" in result
            ? { ...done, error: result.error }
            : { ...done, posted: result },
      );
    },
  };
}
