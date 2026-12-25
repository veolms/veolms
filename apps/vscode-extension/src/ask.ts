import { learningThreadSchema, type CodingFile } from "@veolms/contracts";
import type { CheckResult } from "@veolms/code-checker";

import { ApiError, WrongAccountError, type Api } from "./api.ts";
import { lessonSitePath } from "./panel.ts";

const LIMIT = 20000;
const CUT = "(The rest of the code was cut to fit.)";
const CLOSING = "\n\nWhat am I missing?";
/** The title when the learner wrote none: the first line is then just the start of the question. */
const DEFAULT_TITLE = "Help with a lab check";
const LANG: Record<string, string> = {
  js: "js",
  mjs: "js",
  cjs: "js",
  ts: "ts",
};

/** Keeps the start of a long text and says plainly that the rest was cut. */
const clip = (text: string) =>
  text.length > 1000 ? `${text.slice(0, 1000)} (cut)` : text;

function fenced(file: CodingFile, content = file.content): string {
  const longest = Math.max(
    0,
    ...(content.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longest + 1));
  const lang = LANG[file.path.split(".").pop()?.toLowerCase() ?? ""] ?? "";
  return `**${file.path}**\n${fence}${lang}\n${content}\n${fence}`;
}

/** The question the learner edits before sending. Nothing is sent from here. */
export function askDraft(input: {
  labTitle: string;
  attempt: number;
  result: CheckResult;
  showHiddenInputs: boolean;
  files: CodingFile[];
}): string {
  const { result } = input;
  const lines = [
    `# Help with ${input.labTitle}: ${result.name}`
      .replace(/\s+/g, " ")
      .slice(0, 200),
    "",
    `My check **${result.name}** fails (attempt ${input.attempt}).`,
  ];
  if (result.hidden && !input.showHiddenInputs)
    lines.push("", "It is a hidden check.");
  else {
    if (result.message) lines.push("", clip(result.message));
    else {
      if (result.expected !== undefined)
        lines.push("", `Expected: ${clip(result.expected)}`);
      if (result.actual !== undefined)
        lines.push(`Got: ${clip(result.actual)}`);
    }
    if (result.call) lines.push("", `Call: ${clip(result.call)}`);
  }
  let out = lines.join("\n");
  const limit = LIMIT - CLOSING.length;
  for (const file of input.files) {
    const block = `\n\n${fenced(file)}`;
    if (out.length + block.length <= limit) {
      out += block;
      continue;
    }
    // shortcut: a cut file keeps its start only, until its fence would need to grow past the budget.
    const room =
      limit - out.length - `\n\n${fenced(file, "")}\n\n${CUT}`.length;
    if (room > 0) out += `\n\n${fenced(file, file.content.slice(0, room))}`;
    return `${out}\n\n${CUT}${CLOSING}`;
  }
  return `${out}${CLOSING}`;
}

export function readDraft(
  text: string,
): { title: string; content: string } | { error: string } {
  const [first = "", ...rest] = text.split("\n");
  // No "#" line: the whole text is the question, under a plain title.
  const titled = first.startsWith("#");
  const title = titled ? first.replace(/^#\s*/, "").trim() : DEFAULT_TITLE;
  if (!title) return { error: "Write a title after the #." };
  if (title.length > 255)
    return { error: "Keep the title under 255 characters." };
  const content = (titled ? rest.join("\n") : text).trim();
  if (!content) return { error: "Write your question first." };
  if (content.length > LIMIT)
    return {
      error:
        "Your question is too long. Make it shorter than 20,000 characters.",
    };
  return { title, content };
}

/** The lab a question is about. */
interface AskPlace {
  site: string;
  courseId: string;
  lessonId: string;
  assignmentId: string;
}
/** With `assignmentId` it is among the problem's own posts, not the lesson's. */
interface Posted {
  threadId: string;
  assignmentId?: string;
}

export async function postQuestion(
  deps: { api: Pick<Api, "post" | "account"> },
  at: AskPlace & { account: string },
  draft: { title: string; content: string },
): Promise<Posted | { error: string } | undefined> {
  let result: Posted | { error: string };
  const question = { kind: "question", ...draft, visibility: "public" };
  const send = (path: string, body: object) =>
    deps.api.post(at.site, path, learningThreadSchema, body, at.account);
  try {
    const { courseId, lessonId, assignmentId } = at;
    result = await send(
      `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/threads`,
      { courseId, lessonId, ...question },
    ).then(
      ({ id }) => ({ threadId: id }),
      async (error) => {
        // A challenge's labs have posts of their own: code stays covered there.
        if (!(error instanceof ApiError) || error.code !== "ASK_ABOUT_QUESTION")
          throw error;
        const { id } = await send(
          `/coding-assignments/${encodeURIComponent(assignmentId)}/threads`,
          question,
        );
        return { threadId: id, assignmentId };
      },
    );
  } catch (error) {
    if (error instanceof WrongAccountError) return undefined;
    if (!(error instanceof ApiError)) throw error;
    result = {
      error:
        error.status === 0
          ? "Sending needs the internet. Your draft is kept."
          : (error.serverMessage ?? "Could not send your question. Try again."),
    };
  }
  // Someone else is signed in now: A's reply is not shown to them.
  return (await deps.api.account(at.site)) === at.account ? result : undefined;
}

export const SWITCHED = "You switched accounts. Your draft was not sent.";
const SWITCHED_SENDING =
  "You switched accounts while sending. Look in the lesson's discussion before you send again.";

export interface AskEntry {
  /** Who was signed in when the draft was made: the question goes out as them only. */
  account: string;
  text: string;
  error?: string;
  posted?: Posted;
  busy?: boolean;
}

/** Where "Open it" goes: the lesson's or the problem's page with the new question highlighted, as the website's own link does. */
export function askThreadUrl(
  site: string,
  courseSlug: string,
  lessonSlug: string,
  { threadId, assignmentId }: Posted,
): string {
  if (assignmentId)
    return `${site}/practice/${encodeURIComponent(courseSlug)}/${encodeURIComponent(assignmentId)}?panel=discussion&thread=${encodeURIComponent(threadId)}`;
  return `${site}${lessonSitePath(courseSlug, lessonSlug)}?thread=${encodeURIComponent(threadId)}&focus=comment`;
}

/** The strip's "Ask about this check": one draft per account and lab, edited in the strip, sent only on Post. */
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
    /** An unposted draft of the same account is kept, never overwritten. */
    begin(labKey: string, account: string, text: string, error?: string) {
      const old = entries.get(key(labKey, account));
      if (old && !old.posted) return;
      set(labKey, { account, text, ...(error ? { error } : {}) });
    },
    /** Typing: no redraw (the page is showing it). */
    edit(labKey: string, account: string, text: string) {
      const e = entries.get(key(labKey, account));
      if (e && !e.posted && !e.busy) e.text = text;
    },
    cancel(labKey: string, account: string) {
      if (entries.delete(key(labKey, account))) deps.changed();
    },
    async post(labKey: string, account: string, at: AskPlace) {
      const e = entries.get(key(labKey, account));
      if (!e || e.busy || e.posted) return;
      const draft = readDraft(e.text);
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
      // Cancelled or replaced meanwhile: the late reply is not shown.
      if (entries.get(key(labKey, account)) !== sending) return;
      const done = { ...sending, busy: false };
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
