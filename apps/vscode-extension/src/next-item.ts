import type { EditorOutline } from "@veolms/contracts";

import { id } from "./flavour.ts";
import { labLocations } from "./lab-layout.ts";
import type { RunState } from "./run-check.ts";
import type { LabArgs } from "./tree-model.ts";

export type Place = { lessonId: string; assignmentId?: string };
export type At = Place & { site: string; courseId: string };

/**
 * The next unfinished lab the learner may open (locked lessons are never in
 * `labLocations`): after `from` in outline order, else an earlier one.
 */
export function nextLab(
  outline: EditorOutline,
  from: Place,
): { lessonId: string; assignmentId: string; title: string } | undefined {
  const labs = [...labLocations(outline).values()];
  const lessons = outline.sections.flatMap((s) => s.lessons.map((l) => l.id));
  const lessonAt = (lessonId: string) => lessons.indexOf(lessonId);
  let pivot = labs.findIndex((l) => l.assignmentId === from.assignmentId);
  let keepPivot = false;
  if (pivot < 0) {
    // Its lab is gone or locked: start after that lesson's place, or from the beginning.
    // Labs of that same lesson are still open to offer, so the place itself is not dropped.
    const at = lessonAt(from.lessonId);
    pivot =
      at < 0 ? -1 : labs.findLastIndex((l) => lessonAt(l.lesson.id) <= at);
    keepPivot = true;
  }
  const order = [
    ...labs.slice(pivot + 1),
    ...labs.slice(0, keepPivot ? pivot + 1 : Math.max(pivot, 0)),
  ];
  const found = order.find(
    (l) => !l.lab.done && l.assignmentId !== from.assignmentId,
  );
  return (
    found && {
      lessonId: found.lesson.id,
      assignmentId: found.assignmentId,
      title: found.lab.title,
    }
  );
}

/** After a quiz: an undone lab of its own lesson, else the next one in the course. */
export function labAfterQuiz(
  outline: EditorOutline,
  lessonId: string,
): ReturnType<typeof nextLab> {
  const own = [...labLocations(outline).values()].find(
    (l) => l.lesson.id === lessonId && !l.lab.done,
  );
  return own
    ? { lessonId, assignmentId: own.assignmentId, title: own.lab.title }
    : nextLab(outline, { lessonId });
}

/** Reads the outline for a result already on screen; `show` only if it still is. */
export async function addNext<T>(
  isStill: () => boolean,
  outline: () => Promise<T>,
  show: (outline: T) => void,
): Promise<void> {
  let read: T;
  try {
    read = await outline();
  } catch {
    return; // no next step without the outline
  }
  if (isStill()) show(read);
}

/** Every local check passed and the server has not said otherwise. */
export function isWin(state: RunState): boolean {
  if (state.phase !== "finished") return false;
  const { results } = state.report;
  if (results.length === 0 || !results.every((r) => r.passed)) return false;
  if (state.status === "waiting" || state.status === "checking") return true;
  return (
    state.status === "confirmed" &&
    state.server !== undefined &&
    state.server.passed === state.server.total
  );
}

export function winModel(
  state: RunState,
  outline: EditorOutline | undefined,
  at: At,
): { win: boolean; next?: { title: string; args: LabArgs } } {
  if (!isWin(state)) return { win: false };
  const next = outline && nextLab(outline, at);
  return next
    ? {
        win: true,
        next: {
          title: next.title,
          args: {
            site: at.site,
            courseId: at.courseId,
            lessonId: next.lessonId,
            assignmentId: next.assignmentId,
          },
        },
      }
    : { win: true };
}

/** Looks again at click time, so a lesson that locked or a verdict that changed opens nothing. */
export async function nextAtClick(
  deps: {
    state(): RunState | undefined;
    outline(): Promise<EditorOutline | undefined>;
    /** Who is signed in to the site now. */
    account(): Promise<unknown>;
    /** Who was signed in when the run started. */
    ranUnder(): unknown;
    executeCommand(command: string, args: LabArgs): PromiseLike<unknown>;
  },
  at: At,
): Promise<boolean> {
  // The account at the click: another sign-in while we look opens nothing.
  const who = await deps.account();
  const outline = await deps.outline();
  const state = deps.state();
  if (!state || deps.ranUnder() !== who || (await deps.account()) !== who)
    return false;
  const { next } = winModel(state, outline, at);
  if (!next) return false;
  await deps.executeCommand(id("openLab"), next.args);
  return true;
}
