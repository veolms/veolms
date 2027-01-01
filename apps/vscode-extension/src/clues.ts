/**
 * "Clues from your class": what other learners wrote about the lab on screen,
 * read from the lesson's discussion on the site. Nothing is asked for before
 * the Help tab shows it, and only one lab's clues are kept.
 */

import {
  learningRepliesListResponseSchema,
  learningReplySchema,
  learningThreadsListResponseSchema,
  toggleLikeResponseSchema,
  type LearningReply,
  type LearningThread,
} from "@veolms/contracts";

import { ApiError, wayOut, type Api } from "./api.ts";
import { plainTask } from "./lab-html.ts";
import { FENCE } from "./task-html.ts";

/** What one person wrote. */
export interface Said {
  id: string;
  who: string;
  /** Beside their name: a team title, or "Instructor". */
  badge?: string;
  at: string;
  text: string;
  /** The parts with code: covered until opened, so nobody reads a solution by accident. */
  code?: string;
}

export interface Clue extends Said {
  kind: "clue" | "question";
  likes: number;
  liked: boolean;
  replies: number;
  /** No more replies are taken. */
  locked: boolean;
  /** The replies, once opened and read. */
  thread?: Said[];
  /** Why the replies could not be read. */
  failed?: string;
  /** The reply being written, and how sending it goes. */
  draft: string;
  sending?: boolean;
  error?: string;
}

export interface Clues {
  state: "idle" | "loading" | "ready" | "failed";
  /** Why they could not be read, as what to do. */
  why?: string;
  list: Clue[];
  /** There are more than these. */
  more: boolean;
  /** What a press just did, for a screen reader. Numbered: the same words again are said again. */
  told?: { n: number; words: string };
}

/** How soon opening Help looks for new clues again. */
const AGAIN_MS = 30_000;

/** The lab, where it is on the site, and who reads there. */
export interface CluesAt {
  labKey: string;
  account: string;
  site: string;
  courseId: string;
  lessonId: string;
  assignmentId: string;
}

const none = (): Clues => ({ state: "idle", list: [], more: false });

/** Words to read at once, and the parts with code. The line that names a piece of code goes with it. */
export function wordsAndCode(content: string): { text: string; code?: string } {
  const words: string[][] = [[]];
  const code: string[] = [];
  let fence = "";
  for (const line of content.split(/\r?\n/)) {
    if (fence) {
      const end = line.trim();
      if (end.startsWith(fence) && !end.replaceAll(fence[0]!, "")) fence = "";
      else code.push(line);
      continue;
    }
    fence = FENCE.exec(line)?.[2] ?? "";
    if (fence) {
      const label = words.at(-1)!;
      if (code.length) code.push("");
      // A few words alone above the code. More than that is what they have to say.
      if (label.length === 1 && /^.{1,40}(\*\*|:)$/.test(label[0]!.trim()))
        code.push(plainTask(label.pop()!));
      words.push([]);
    } else if (line.trim()) words.at(-1)!.push(line);
    else words.push([]);
  }
  return {
    text: words
      .map((lines) => plainTask(lines.join("\n"), Infinity))
      .filter(Boolean)
      .join("\n\n"),
    ...(code.length && { code: code.join("\n") }),
  };
}

const said = (p: LearningThread | LearningReply): Said => ({
  id: p.id,
  who: p.isOwn ? "You" : p.author.displayName,
  badge:
    p.author.title?.trim() ||
    (p.author.role === "Instructor" ? "Instructor" : undefined),
  at: p.createdAt,
  ...wordsAndCode(p.content),
});

const clueOf = (t: LearningThread): Clue => ({
  ...said(t),
  kind: t.kind === "comment" ? "clue" : "question",
  likes: t.likesCount,
  liked: !!t.isLiked,
  replies: t.repliesCount,
  locked: t.isLocked,
  // With no replies there is nothing to read.
  thread: t.repliesCount ? undefined : [],
  draft: "",
});

/** The site's own words for a refusal it explains; else what the learner can do. */
const why = (error: unknown): string =>
  (error instanceof ApiError &&
    [400, 403, 409].includes(error.status) &&
    error.serverMessage) ||
  wayOut(error);

export function createClues(deps: {
  api: Pick<Api, "get" | "post">;
  changed(): void;
}) {
  const { api, changed } = deps;
  let open:
    { at: CluesAt; view: Clues; cursor?: string; readAt: number } | undefined;
  /** Replies being written, by account and clue: they come back with the lab. */
  const drafts = new Map<string, string>();
  const find = (id: string) => open?.view.list.find((c) => c.id === id);
  let n = 0;
  const tell = (words: string) => (open!.view.told = { n: ++n, words });
  const is = (labKey: string, account: string) =>
    open?.at.labKey === labKey && open.at.account === account;

  /**
   * The first clues, or with `more` the next ones after them. Asked for again, the first ones
   * bring what is new: it goes last, and nothing on screen moves.
   */
  async function load(at: CluesAt, more = false): Promise<void> {
    if (!is(at.labKey, at.account)) open = { at, view: none(), readAt: 0 };
    const mine = open!;
    const { view } = mine;
    const again = view.state === "ready" && !more;
    if (
      view.state === "loading" ||
      (again && Date.now() - mine.readAt < AGAIN_MS) ||
      (view.state === "ready" && more && !view.more)
    )
      return;
    if (!mine.cursor || again) mine.readAt = Date.now();
    if (!again) {
      view.state = "loading";
      changed();
    }
    const query = new URLSearchParams({
      assignmentId: at.assignmentId,
      sort: "popular",
      ...(mine.cursor && !again && { cursor: mine.cursor }),
    });
    try {
      const page = await api.get(
        at.site,
        `/courses/${encodeURIComponent(at.courseId)}/lessons/${encodeURIComponent(at.lessonId)}/threads?${query}`,
        learningThreadsListResponseSchema,
        at.account,
      );
      for (const t of page.threads) {
        const old = view.list.find((c) => c.id === t.id);
        // Its replies are read again when they are opened again.
        if (old)
          old.replies = Math.max(t.repliesCount, old.thread?.length ?? 0);
        else
          view.list.push({
            ...clueOf(t),
            draft: drafts.get(`${at.account}\n${t.id}`) ?? "",
            sending: busy.has(`reply ${at.account} ${t.id}`),
          });
      }
      if (!again) {
        mine.cursor = page.nextCursor ?? undefined;
        view.more = !!mine.cursor;
        view.state = "ready";
      }
    } catch (error) {
      // What is on screen is still true.
      if (again) return;
      view.state = "failed";
      view.why = why(error);
    }
    if (open === mine) changed();
  }

  /** Under way: a second press does nothing. */
  const busy = new Set<string>();
  /**
   * One call about a clue. `now` is that clue when the call is through: the list may have been
   * read anew meanwhile.
   */
  async function once(
    what: string,
    id: string,
    work: (clue: Clue, at: CluesAt, now: () => Clue) => Promise<void>,
  ): Promise<void> {
    const clue = find(id);
    const { at } = open ?? {};
    const key = `${what} ${at?.account} ${id}`;
    if (!clue || !at || busy.has(key)) return;
    busy.add(key);
    try {
      await work(clue, at, () =>
        open?.at.account === at.account ? (find(id) ?? clue) : clue,
      );
    } finally {
      busy.delete(key);
      changed();
    }
  }

  return {
    view: (labKey: string, account: string): Clues =>
      is(labKey, account) ? open!.view : none(),
    load,
    /** The replies, read again each time they are opened: an answer may have come. */
    replies: (id: string) =>
      once("replies", id, async (clue, at) => {
        const before = new Set(clue.thread);
        clue.failed = undefined;
        try {
          // shortcut: the first 100 replies, until a clue in VS Code gets more than that.
          const { replies, totalCount } = await api.get(
            at.site,
            `/threads/${encodeURIComponent(id)}/replies?limit=100`,
            learningRepliesListResponseSchema,
            at.account,
          );
          const fresh = replies.map(said);
          // One sent while these were on their way is not among them.
          const mine = (clue.thread ?? []).filter(
            (r) => !before.has(r) && !fresh.some((f) => f.id === r.id),
          );
          clue.thread = [...fresh, ...mine];
          clue.replies = (totalCount ?? replies.length) + mine.length;
        } catch (error) {
          clue.failed = why(error);
        }
      }),
    /** Helpful, or not any more: shown at once, and taken back if the site refuses. */
    like: (id: string) =>
      once("like", id, async (clue, at) => {
        const set = (liked: boolean) => {
          clue.liked = liked;
          clue.likes += liked ? 1 : -1;
        };
        set(!clue.liked);
        clue.error = undefined;
        changed();
        try {
          await api.post(
            at.site,
            "/interactions/likes",
            toggleLikeResponseSchema,
            { targetType: "thread", targetId: id, desiredLiked: clue.liked },
            at.account,
          );
        } catch (error) {
          set(!clue.liked);
          clue.error = `That was not saved. ${why(error)}`;
        }
      }),
    /** Typing a reply: no redraw (the page is showing it). */
    draft(id: string, text: string) {
      const clue = find(id);
      if (!clue || clue.sending) return;
      clue.draft = text;
      drafts.set(`${open!.at.account}\n${id}`, text);
    },
    reply: (id: string) =>
      once("reply", id, async (clue, at, now) => {
        const content = clue.draft.trim();
        clue.error = content ? undefined : "Write your reply first.";
        if (!content) return;
        clue.sending = true;
        changed();
        try {
          const reply = await api.post(
            at.site,
            `/threads/${encodeURIComponent(id)}/replies`,
            learningReplySchema,
            { content },
            at.account,
          );
          drafts.delete(`${at.account}\n${id}`);
          const { thread } = now();
          if (thread && !thread.some((r) => r.id === reply.id)) {
            thread.push({ ...said(reply), who: "You" });
            now().replies++;
          }
          now().draft = "";
          if (now() === find(id)) tell("Your reply is sent.");
        } catch (error) {
          now().error = `Your reply was not sent. ${why(error)}`;
        }
        now().sending = false;
      }),
    /** One the learner just shared: on top. */
    add(labKey: string, account: string, thread: LearningThread) {
      if (!is(labKey, account)) return;
      const clue = { ...clueOf(thread), who: "You" };
      open!.view.list.unshift(clue);
      tell(
        clue.kind === "clue"
          ? "Your clue is shared."
          : "Your question is posted.",
      );
    },
    /** Another lab or account: read anew when Help shows them again. */
    clear() {
      open = undefined;
    },
  };
}
