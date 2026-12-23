import {
  courseQuizAssignmentsResponseSchema,
  learnerQuizAttemptSchema,
  myQuizAssignmentsResponseSchema,
  quizAnswerSyncResponseSchema,
  quizHistoryResponseSchema,
  quizResultSchema,
  type LearnerQuizAttempt,
  type MyQuizAssignment,
  type QuizResult,
} from "@veolms/contracts";

import { ApiError, WrongAccountError, type Api } from "./api.ts";
import {
  move,
  pick,
  questionFile,
  resultLines,
  saveBody,
  splitPrompt,
  typeAnswer,
  unanswered,
  type QuestionCode,
  type QuizSession,
} from "./quiz-model.ts";
import type { QuizStripMessage, QuizStripModel } from "./quiz-strip-html.ts";

export interface QuizDeps {
  api: Pick<Api, "get" | "post" | "put">;
  /** The account the site is signed in as now, if any. */
  who(site: string): Promise<string | undefined>;
  render(model: QuizStripModel): void;
  terminal: { write(lines: string[]): void };
  /** Runs the code under this file name, `Question 1.js` (the glue picks the folder). */
  runCode(code: QuestionCode, file: string): Promise<void>;
  openWebsite(url: string): void;
  /** Says Cmd instead of Ctrl. */
  mac: boolean;
  /** The logo, inline (see logoSvg). */
  logo: string;
}

export interface QuizOpenArgs {
  site: string;
  courseId: string;
  lessonId: string;
  assignmentId: string;
  /** Where "Open on the website" goes; the site itself when not given. */
  pageUrl?: string;
  /** The panel's title until the quiz's own is read. */
  title?: string;
}

const NOT_SAVED = "Not saved yet. Check your internet.";
const SUBMITTED =
  "This quiz was already submitted. Open it again to see the result.";
const OFFLINE =
  "Quizzes need the internet. Your saved answers are kept on ProCodrr.";
/** The attempt was submitted somewhere else: the website, or another window. */
const isClosed = (e: unknown) =>
  e instanceof ApiError && e.status === 409 && e.code === "ATTEMPT_NOT_ACTIVE";
/** A message before it gets the panel's title line. */
type Message = {
  kind: "message";
  text: string;
  website?: boolean;
  refresh?: boolean;
  retry?: boolean;
};
const message = (
  text: string,
  more: { website?: true; retry?: true } = {},
): Message => ({
  kind: "message",
  text,
  ...more,
});

/** Only when the past attempts cannot be read: a quiz already taken does not spend another attempt, the learner chooses. */
const taken = (entry: MyQuizAssignment, maxAttempts: number): Message => {
  const left = entry.attemptCount < maxAttempts;
  const best =
    entry.bestScore === null
      ? ""
      : ` Your best score is ${Math.round(entry.bestScore)}%.`;
  const last =
    entry.latestPassed === null
      ? ""
      : entry.latestPassed
        ? " Your last try passed."
        : " Your last try did not pass.";
  return message(
    `${left ? "You have already taken this quiz." : "You have used all your attempts for this quiz."}${best}${last}`,
    left ? { retry: true } : {},
  );
};

type State = {
  args: QuizOpenArgs;
  account: string;
  maxAttempts: number;
  title: string;
  /** The highest attempt number the learner has used. */
  used: number;
  /** The attempt in progress, until it is submitted. */
  activeId?: string;
  session?: QuizSession;
  history: { attemptId: string; label: string }[];
  screen: "question" | "result" | "message";
  result?: QuizResult;
  text?: Message;
  confirming: boolean;
  saving: number;
  /** The current question's last pick or text is saved; cleared by the next change or move. */
  saved: boolean;
  notice?: string;
  /** Questions whose last save failed; submit saves them again first. */
  unsaved: Set<string>;
  /** Saves and submits go out one after the other, so the last pick wins. */
  queue: Promise<unknown>;
};

const label = (
  h: ReturnType<typeof quizHistoryResponseSchema.parse>[number],
) =>
  h.status === "in_progress"
    ? `Attempt ${h.attemptNumber}: in progress`
    : `Attempt ${h.attemptNumber}: ${Math.round(h.score)}%, ${h.passed ? "passed" : "not passed"}`;

export function createQuizController(deps: QuizDeps) {
  let s: State | undefined;

  /** Still the same quiz, for the same account, as when the call began. */
  const fresh = async (st: State) =>
    // `s` is read after the wait: a quiz left meanwhile must not be drawn back.
    (await deps.who(st.args.site)) === st.account && s === st;

  const frame = (title: string) => ({
    title,
    mac: deps.mac,
    logo: deps.logo,
  });

  /** The other attempts: the one on screen is not a past one to go to. */
  const others = (st: State, onScreen: string) =>
    st.history.filter((h) => h.attemptId !== onScreen);

  const modelOf = (st: State): QuizStripModel => {
    if (st.screen === "message") return { ...frame(st.title), ...st.text! };
    if (st.screen === "result")
      return {
        ...frame(st.title),
        kind: "result",
        result: st.result!,
        history: others(st, st.result!.attemptId),
        canRetry: st.used < st.maxAttempts,
      };
    const session = st.session!;
    const code = splitPrompt(
      session.questions[session.index]?.prompt ?? "",
    ).code;
    return {
      ...frame(st.title),
      kind: "question",
      session,
      saving: st.saving > 0,
      saved: st.saved,
      canRun: code?.runnable ?? false,
      confirming: st.confirming,
      history: others(st, session.attemptId),
      ...(st.notice ? { notice: st.notice } : {}),
    };
  };

  /** Paints only if nothing changed since the call began. */
  async function paint(st: State) {
    const model = modelOf(st); // as it is now, not after the account check
    if (await fresh(st)) deps.render(model);
  }

  function failure(e: unknown): Message | null {
    if (e instanceof WrongAccountError) return null;
    if (e instanceof ApiError) {
      if (e.status === 0) return message(OFFLINE);
      if (e.status === 409 && e.code === "MAX_ATTEMPTS_REACHED")
        return message("You have used all your attempts for this quiz.");
      if (e.status === 403 && e.code === "QUIZ_NOT_AVAILABLE")
        return message("This quiz is not open right now.");
      if (e.status === 409 && e.code === "QUIZ_ATTEMPT_BEING_CHECKED")
        return message(
          "Your last answers are still being checked. Open the quiz again in a minute.",
        );
      if (e.status === 401) return message("Sign in to see this quiz.");
    }
    return message("This quiz could not be opened. Try again in a minute.");
  }

  const begin = (st: State, attempt: LearnerQuizAttempt) => {
    st.session = {
      attemptId: attempt.id,
      questions: attempt.questions,
      index: 0,
      answers: Object.fromEntries(
        Object.entries(attempt.answers).map(([id, a]) => [
          id,
          {
            selectedOptionIds: a.selectedOptionIds,
            ...(a.textResponse !== undefined
              ? { textResponse: a.textResponse }
              : {}),
          },
        ]),
      ),
    };
    st.activeId = attempt.id;
    st.used = Math.max(st.used, attempt.attemptNumber);
    st.screen = "question";
    st.confirming = false;
    st.notice = undefined;
    st.unsaved.clear(); // a new attempt owes nothing from the last one
  };

  const startAttempt = async (st: State) =>
    begin(
      st,
      await deps.api.post(
        st.args.site,
        `/quiz-assignments/${st.args.assignmentId}/attempts`,
        learnerQuizAttemptSchema,
        undefined,
        st.account,
      ),
    );

  async function loadHistory(st: State) {
    try {
      // The server lists this quiz's attempts only, newest first.
      const all = await deps.api.get(
        st.args.site,
        `/me/quizzes/history?assignmentId=${encodeURIComponent(st.args.assignmentId)}`,
        quizHistoryResponseSchema,
        st.account,
      );
      st.history = all.map((h) => ({ attemptId: h.id, label: label(h) }));
    } catch {
      st.history = [];
    }
  }

  function showResult(st: State, result: QuizResult) {
    st.used = Math.max(st.used, result.attemptNumber);
    st.result = result;
    if (result.beingChecked) {
      st.screen = "message";
      st.text = {
        kind: "message",
        text: "Your written answers are being checked. Look again in a minute.",
        refresh: true,
      };
    } else {
      st.screen = "result";
      deps.terminal.write(resultLines(result));
    }
  }

  /** A finished try's result, with the past attempts to pick from; nothing is spent. */
  function showPast(st: State, result: QuizResult) {
    if (result.beingChecked) return showResult(st, result);
    st.used = Math.max(st.used, result.attemptNumber);
    st.result = result;
    st.screen = "result";
  }

  const readResult = (st: State, attemptId: string) =>
    deps.api.get(
      st.args.site,
      `/quiz-attempts/${attemptId}/result`,
      quizResultSchema,
      st.account,
    );

  /** Runs `work` after the saves already on their way. */
  const enqueue = <T>(st: State, work: () => Promise<T>): Promise<T> => {
    const next = st.queue.then(work, work);
    st.queue = next.catch(() => undefined);
    return next;
  };

  /** True when saved; a failed save is remembered until one succeeds. */
  async function putAnswer(st: State, questionId: string) {
    try {
      await enqueue(st, () =>
        deps.api.put(
          st.args.site,
          `/quiz-attempts/${st.session!.attemptId}/answers`,
          saveBody(st.session!, questionId),
          quizAnswerSyncResponseSchema,
          st.account,
        ),
      );
      st.unsaved.delete(questionId);
    } catch (e) {
      if (e instanceof WrongAccountError || isClosed(e)) throw e;
      st.unsaved.add(questionId);
    }
    st.notice = st.unsaved.size ? NOT_SAVED : undefined;
    return !st.unsaved.has(questionId);
  }

  /** The attempt was submitted elsewhere: its result takes the question's place. */
  async function showClosed(st: State, attemptId: string) {
    if (st.activeId !== attemptId) return; // another save already got here
    st.activeId = undefined;
    try {
      const result = await readResult(st, attemptId);
      if (!(await fresh(st))) return;
      st.unsaved.clear();
      st.confirming = false;
      st.notice = undefined;
      showResult(st, result);
      await loadHistory(st);
    } catch (e) {
      if (e instanceof WrongAccountError) return;
      st.activeId = attemptId;
      st.notice = SUBMITTED;
    }
    await paint(st);
  }

  async function save(st: State, questionId: string) {
    const { attemptId } = st.session!;
    st.saving++;
    st.saved = false;
    let ok = false;
    try {
      // Queued before the first await (a submit right behind it must go out after it), and
      // joined at once so a quick failure is never left without a handler.
      [ok] = await Promise.all([
        putAnswer(st, questionId),
        paint(st), // the pick is on screen before the save ends
      ]);
    } catch (e) {
      if (e instanceof WrongAccountError) return; // nothing to show
      if (isClosed(e)) return await showClosed(st, attemptId);
      throw e;
    } finally {
      st.saving--;
    }
    st.saved = ok && !st.notice && st.saving === 0;
    await paint(st);
  }

  async function submit(st: State) {
    const session = st.session!;
    for (const id of [...st.unsaved]) {
      let saved = false;
      try {
        saved = await putAnswer(st, id);
      } catch (e) {
        if (isClosed(e)) await showClosed(st, session.attemptId);
        return;
      }
      if (!saved) return await paint(st); // never grade an answer we lack
    }
    const gaps = unanswered(session);
    if (gaps > 0 && !st.confirming) {
      st.confirming = true;
      return paint(st);
    }
    try {
      const result = await enqueue(st, () =>
        deps.api.post(
          st.args.site,
          `/quiz-attempts/${session.attemptId}/submit`,
          quizResultSchema,
          gaps > 0 ? { allowIncomplete: true } : undefined,
          st.account,
        ),
      );
      if (!(await fresh(st))) return;
      st.activeId = undefined;
      st.confirming = false;
      st.notice = undefined;
      showResult(st, result);
      await loadHistory(st);
    } catch (e) {
      if (e instanceof WrongAccountError || !(await fresh(st))) return;
      st.notice =
        e instanceof ApiError && e.status === 0
          ? "Not submitted yet. Check your internet."
          : "This quiz could not be submitted. Check your answers and try again.";
    }
    await paint(st);
  }

  /** True when a question (or a past result) is on screen, not a message such as "not open right now". */
  async function open(args: QuizOpenArgs): Promise<boolean> {
    const st: State = {
      args,
      account: "",
      title: args.title ?? "Quiz",
      maxAttempts: 1,
      used: 0,
      history: [],
      screen: "message",
      confirming: false,
      saving: 0,
      saved: false,
      unsaved: new Set(),
      queue: Promise.resolve(),
    };
    s = st;
    const account = await deps.who(args.site);
    if (s !== st) return false;
    if (!account) {
      deps.render({
        ...frame(st.title),
        ...message("Sign in to see this quiz."),
      });
      return false;
    }
    st.account = account;
    try {
      const assignments = await deps.api.get(
        args.site,
        `/courses/${args.courseId}/quiz-assignments`,
        courseQuizAssignmentsResponseSchema,
        account,
      );
      const a = assignments.find((x) => x.id === args.assignmentId);
      if (!a) {
        st.text = message("This quiz is not open right now.");
      } else {
        st.title = a.quizTitle;
        st.maxAttempts = a.maxAttempts;
        const now = Date.now();
        const outside =
          (a.availableFrom && Date.parse(a.availableFrom) > now) ||
          (a.availableUntil && Date.parse(a.availableUntil) < now);
        if (a.timeLimitSeconds)
          st.text = message("This quiz is timed. Open it on the website.", {
            website: true,
          });
        else if (outside)
          st.text = message("This quiz is not open right now.", {
            website: true,
          });
      }
      if (!st.text) {
        const mine = await deps.api.get(
          args.site,
          "/me/quizzes",
          myQuizAssignmentsResponseSchema,
          account,
        );
        const entry = mine.assignments.find((x) => x.id === args.assignmentId);
        // Closed while reading: starting an attempt now would spend it on nobody.
        if (s !== st) return false;
        st.used = entry?.attemptCount ?? 0;
        if (entry?.activeAttemptId)
          begin(
            st,
            await deps.api.get(
              args.site,
              `/quiz-attempts/${entry.activeAttemptId}`,
              learnerQuizAttemptSchema,
              account,
            ),
          );
        else if (!entry?.attemptCount) await startAttempt(st);
        await loadHistory(st);
        if (!st.session && entry) {
          // Taken before: show the newest try, with the older ones to pick; Try again is the learner's call.
          const newest = st.history[0];
          if (newest) showPast(st, await readResult(st, newest.attemptId));
          else st.text = taken(entry, st.maxAttempts);
        }
      }
    } catch (e) {
      st.text = failure(e) ?? undefined;
      if (!st.text) return false;
    }
    if (st.text) st.screen = "message";
    await paint(st);
    return st.screen !== "message";
  }

  async function handle(m: QuizStripMessage) {
    const st = s;
    if (!st) return;
    // An answer and a submit are queued at once: "All lessons" right behind them closes this quiz before an account
    // check could answer (they go out only as this account). Moving stays in step with them.
    const atOnce = ["pick", "text", "next", "back", "submit"].includes(m.type);
    if (!atOnce && !(await fresh(st))) return;
    const session = st.session;
    try {
      switch (m.type) {
        case "pick":
        case "text": {
          if (st.screen !== "question" || !session) return;
          const q = session.questions[session.index];
          st.session =
            m.type === "pick"
              ? pick(session, m.n - 1)
              : typeAnswer(session, m.value);
          if (!q || st.session === session) return;
          st.confirming = false;
          st.notice = st.unsaved.size ? NOT_SAVED : undefined;
          return await save(st, q.id);
        }
        case "next":
        case "back":
          if (st.screen !== "question" || !session) return;
          st.session = move(session, m.type === "next" ? 1 : -1);
          st.confirming = false;
          st.saved = false;
          return await paint(st);
        case "submit":
          if (st.screen !== "question" || !session) return;
          return await submit(st);
        case "run": {
          const q = session?.questions[session.index];
          const code = q && splitPrompt(q.prompt).code;
          if (!session || !q || !code?.runnable) return;
          return await deps.runCode(
            code,
            questionFile(session.index, code.ext),
          );
        }
        case "website":
          return deps.openWebsite(st.args.pageUrl ?? st.args.site);
        case "refresh": {
          if (!st.result) return;
          const result = await readResult(st, st.result.attemptId);
          if (!(await fresh(st))) return;
          // A result already shown is not written to the terminal again.
          if (st.result.beingChecked) showResult(st, result);
          else showPast(st, result);
          return await paint(st);
        }
        case "retry":
          if (
            !(
              st.screen === "result" ||
              (st.screen === "message" && st.text?.retry)
            ) ||
            st.used >= st.maxAttempts
          )
            return;
          await startAttempt(st);
          await loadHistory(st);
          return await paint(st);
        case "view": {
          if (m.attemptId === st.activeId && st.session) {
            st.screen = "question";
            return await paint(st);
          }
          const result = await readResult(st, m.attemptId);
          if (!(await fresh(st))) return;
          showPast(st, result);
          return await paint(st);
        }
      }
    } catch (e) {
      if (e instanceof WrongAccountError || !(await fresh(st))) return;
      const text = failure(e);
      const offline = e instanceof ApiError && e.status === 0;
      if (offline && st.screen === "question") {
        // The question stays, with an answer that may not be saved yet.
        st.notice = st.unsaved.size
          ? NOT_SAVED
          : "Past attempts need the internet.";
        await paint(st);
      } else if (text) {
        st.text = offline && st.result ? { ...text, refresh: true } : text;
        st.screen = "message";
        await paint(st);
      }
    }
  }

  return {
    open,
    handle,
    close() {
      s = undefined;
    },
    /** The open question's code, for the read-only editor. */
    current(): QuestionCode | null {
      const q = s?.session?.questions[s.session.index];
      return s?.screen === "question" && q ? splitPrompt(q.prompt).code : null;
    },
  };
}

export type QuizController = ReturnType<typeof createQuizController>;
