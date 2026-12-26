import type { EditorOutline } from "@veolms/contracts";

import { labLocations } from "./lab-layout.ts";
import { sha256 } from "./local-fs.ts";
import { nextLab } from "./next-item.ts";
import type { LabArgs, OpenArgs } from "./tree-model.ts";

export type LastOpened = {
  kind: "lab" | "quiz" | "notes";
  courseId: string;
  lessonId: string;
  /** The lab's, or the quiz's, assignment. */
  assignmentId?: string;
  title: string;
  at: number;
};

/**
 * P4: the last opened item when it is unlocked and unfinished, else the next unfinished lab.
 * With nothing opened yet, the first unfinished lab.
 */
export function continueTarget(
  last: LastOpened | undefined,
  outline: EditorOutline | undefined,
  quizPassed?: boolean,
): Omit<LastOpened, "at"> | undefined {
  if (!outline) return undefined;
  if (last) {
    const { at: _at, ...item } = last;
    const lesson = outline.sections
      .flatMap((s) => s.lessons)
      .find((l) => l.id === last.lessonId);
    if (lesson && !lesson.locked && last.courseId === outline.course.id) {
      const open =
        last.kind === "lab"
          ? labLocations(outline).get(last.assignmentId ?? "")?.lab.done ===
            false
          : last.kind === "quiz"
            ? lesson.quizAssignmentId === last.assignmentId &&
              quizPassed !== true
            : !lesson.done;
      if (open) return item;
    }
  }
  // No lesson has the empty id, so with no `last` this starts from the beginning.
  const next = nextLab(outline, {
    lessonId: last?.lessonId ?? "",
    assignmentId: last?.assignmentId,
  });
  return (
    next && {
      kind: "lab",
      courseId: outline.course.id,
      lessonId: next.lessonId,
      assignmentId: next.assignmentId,
      title: next.title,
    }
  );
}

export function createLastOpened(
  memento: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
  },
  now: () => number,
) {
  const key = (site: string, account: string) =>
    `lastOpened:${sha256(`${site}\n${account}`)}`;
  return {
    get: (site: string, account: string) =>
      memento.get<LastOpened>(key(site, account)),
    async set(site: string, account: string, item: Omit<LastOpened, "at">) {
      await memento.update(key(site, account), { ...item, at: now() });
    },
  };
}

export type ContinueAction =
  | { command: "openLab"; args: LabArgs }
  | { command: "openQuiz"; args: OpenArgs }
  | { command: "openNotes"; args: OpenArgs };

/** What a click on Continue runs, from the outline read at click time (a lesson locked since then opens nothing). */
export function continueAtClick(
  last: LastOpened | undefined,
  outline: EditorOutline | undefined,
  quizPassed: boolean | undefined,
  site: string,
): ContinueAction | undefined {
  const t = continueTarget(last, outline, quizPassed);
  return t && actionOf(t, site);
}

function actionOf(t: Omit<LastOpened, "at">, site: string): ContinueAction {
  const base = { site, courseId: t.courseId, lessonId: t.lessonId };
  if (t.kind === "lab")
    return {
      command: "openLab",
      args: { ...base, assignmentId: t.assignmentId ?? "" },
    };
  if (t.kind === "quiz")
    return {
      command: "openQuiz",
      args: { ...base, kind: "quiz", quizAssignmentId: t.assignmentId },
    };
  return { command: "openNotes", args: { ...base, kind: "notes" } };
}

/** Stores the item only if the account that opened it is still the one signed in. */
export function createRemember(deps: {
  who(site: string): Promise<string | undefined>;
  set(
    site: string,
    account: string,
    item: Omit<LastOpened, "at">,
  ): Promise<void>;
}) {
  return async (
    site: string,
    account: string,
    item: Omit<LastOpened, "at">,
  ): Promise<void> => {
    if ((await deps.who(site)) === account) await deps.set(site, account, item);
  };
}

export interface ContinueDeps {
  who(site: string): Promise<string | undefined>;
  last(site: string, account: string): LastOpened | undefined;
  /** The course id when the learner has exactly one: where to start before anything was opened. */
  onlyCourse(site: string): Promise<string | undefined>;
  /** What is already known (memory or the saved copy): no network. The row of a `last` uses only this. */
  cachedOutline(
    site: string,
    courseId: string,
  ): Promise<EditorOutline | undefined>;
  /** `fresh` skips the remembered copy: the click must see a lock that came after the row was drawn. */
  outline(
    site: string,
    courseId: string,
    fresh?: boolean,
  ): Promise<EditorOutline>;
  /** True when the learner passed the quiz; undefined when unknown (offline). */
  quizPassed(
    site: string,
    assignmentId: string,
    account: string,
  ): Promise<boolean | undefined>;
}

/** The Continue row and its click. Both drop their answer if the signed-in account changed while reading. */
export function createContinue(deps: ContinueDeps) {
  /** `only` is for the row: the one course of the list on screen. A click asks for it itself. */
  async function read(
    site: string,
    fresh: boolean,
    row = false,
    only?: string,
  ) {
    const account = await deps.who(site);
    if (account === undefined) return undefined;
    const last = deps.last(site, account);
    try {
      const courseId =
        last?.courseId ?? (row ? only : await deps.onlyCourse(site));
      if (courseId === undefined) return undefined;
      // Before anything was opened there is no saved copy, so that row may ask the server.
      const outline =
        row && last
          ? await deps.cachedOutline(site, courseId)
          : await deps.outline(site, courseId, fresh);
      // The row never asks about a quiz: a passed one is found out at click time.
      const passed =
        !row && last?.kind === "quiz" && last.assignmentId
          ? await deps
              .quizPassed(site, last.assignmentId, account)
              .catch(() => undefined)
          : undefined;
      if ((await deps.who(site)) !== account) return undefined;
      const t = continueTarget(last, outline, passed);
      return t && { title: t.title, start: !last, action: actionOf(t, site) };
    } catch {
      return undefined;
    }
  }
  return {
    async row(
      site: string,
      only?: string,
    ): Promise<{ title: string; start: boolean } | undefined> {
      const found = await read(site, false, true, only);
      return found && { title: found.title, start: found.start };
    },
    async click(site: string): Promise<ContinueAction | undefined> {
      return (await read(site, true))?.action;
    },
    /** What to say when a click found nothing to open. */
    async nothingWords(site: string | undefined): Promise<string> {
      const account = site && (await deps.who(site));
      if (!site || account === undefined) return "Sign in first.";
      const done = "There is nothing left to continue.";
      if (deps.last(site, account)) return done;
      const choose = "Choose a lesson in the course list.";
      try {
        const courseId = await deps.onlyCourse(site);
        if (courseId === undefined) return choose;
        // Nothing opened here, but every lab may have been passed on the website.
        const labs = [
          ...labLocations(await deps.outline(site, courseId)).values(),
        ];
        return labs.length > 0 && labs.every((l) => l.lab.done) ? done : choose;
      } catch {
        return choose;
      }
    },
  };
}
