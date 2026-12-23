import type { OpenArgs } from "./tree-model.ts";

export interface OpenLessonDeps {
  openNotes(args: OpenArgs): Promise<void>;
  openQuiz(args: OpenArgs): Promise<void>;
  /** The website panel: still used for online labs and lab runs. */
  openPanel(args: OpenArgs): Promise<void>;
  /** Prepares the quiz's example files. Never delays or fails the quiz. */
  quizOpened(args: OpenArgs): Promise<void>;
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
  return deps.openPanel(args);
}
