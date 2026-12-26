import type { EditorOutline } from "@veolms/contracts";

import { wayOut } from "./api.ts";
import {
  isLocalLab,
  lockMessage,
  type LabArgs,
  type OpenArgs,
} from "./tree-model.ts";

export interface OpenLessonDeps {
  openNotes(args: OpenArgs): Promise<void>;
  openQuiz(args: OpenArgs): Promise<void>;
  /** The website panel: still used for online labs and lab runs. */
  openPanel(args: OpenArgs): Promise<void>;
  /** Prepares the quiz's example files. Never delays or fails the quiz. */
  quizOpened(args: OpenArgs): Promise<void>;
  /** For a lab link; `reread` asks the site again. */
  outline(
    site: string,
    courseId: string,
    reread: boolean,
  ): Promise<EditorOutline>;
  openLab(args: LabArgs): Promise<void>;
  showInfo(message: string): void;
  showError(message: string): void;
}

/** The one place that decides where a tree row or a link goes. */
export async function openLesson(
  args: OpenArgs,
  deps: OpenLessonDeps,
): Promise<void> {
  if (args.kind === "notes") return deps.openNotes(args);
  if (args.kind === "quiz") {
    await deps.openQuiz(args);
    void deps.quizOpened(args).catch(() => {});
    return;
  }
  if (args.kind === "lab") return openLinkedLab(args, deps);
  return deps.openPanel(args);
}

/** A lab link opens what a click on the lab's row does. */
async function openLinkedLab(
  args: OpenArgs,
  deps: OpenLessonDeps,
): Promise<void> {
  let outline: EditorOutline;
  try {
    // Read again: the lab may be newer, or locked, since the list was drawn.
    outline = await deps.outline(args.site, args.courseId, true);
  } catch (error) {
    return deps.showError(`The lab could not be opened. ${wayOut(error)}`);
  }
  const lesson = outline.sections
    .flatMap((s) => s.lessons)
    .find((l) => l.id === args.lessonId);
  if (!lesson) return deps.showInfo("This lesson is no longer in the course.");
  if (lesson.locked) return deps.showInfo(lockMessage(lesson.lockReason));
  const lab = lesson.labs?.find((l) => l.assignmentId === args.assignmentId);
  if (!lab) return deps.showInfo("This lab is no longer in the course.");
  if (!isLocalLab(lab)) return deps.openPanel({ ...args, kind: "online-lab" });
  return deps.openLab({
    site: args.site,
    courseId: args.courseId,
    lessonId: args.lessonId,
    assignmentId: lab.assignmentId,
  });
}
