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

/**
 * Opens the lab a button on the panel offered. Looked at again at the click: another
 * account, another page on screen, or a lock that came since opens nothing.
 */
export async function openAtClick(deps: {
  /** Who is signed in to the site now. */
  account(): Promise<unknown>;
  /** The lab to open, as the course stands now; undefined when it may not be. */
  target(): Promise<LabArgs | undefined>;
  /** The page that was clicked is still on screen, and is this account's. */
  still(who: unknown): boolean;
  executeCommand(command: string, args: LabArgs): PromiseLike<unknown>;
}): Promise<boolean> {
  // The account at the click: another sign-in while we look opens nothing.
  const who = await deps.account();
  const args = await deps.target();
  if (!args || (await deps.account()) !== who || !deps.still(who)) return false;
  await deps.executeCommand(id("openLab"), args);
  return true;
}
