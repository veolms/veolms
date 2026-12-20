import type { EditorOutline } from "@veolms/contracts";

import { labLocations } from "./lab-layout.ts";
import { sha256 } from "./local-fs.ts";
import { nextLab } from "./next-item.ts";

export type LastOpened = {
  kind: "lab" | "quiz" | "notes";
  courseId: string;
  lessonId: string;
  /** The lab's, or the quiz's, assignment. */
  assignmentId?: string;
  title: string;
  at: number;
};

/** P4: the last opened item when it is unlocked and unfinished, else the next unfinished lab. */
export function continueTarget(
  last: LastOpened | undefined,
  outline: EditorOutline | undefined,
  quizPassed?: boolean,
): Omit<LastOpened, "at"> | undefined {
  if (!last || !outline) return undefined;
  const { at: _at, ...item } = last;
  const lesson = outline.sections
    .flatMap((s) => s.lessons)
    .find((l) => l.id === last.lessonId);
  if (lesson && !lesson.locked && last.courseId === outline.course.id) {
    const open =
      last.kind === "lab"
        ? labLocations(outline).get(last.assignmentId ?? "")?.lab.done === false
        : last.kind === "quiz"
          ? lesson.quizAssignmentId === last.assignmentId && quizPassed !== true
          : !lesson.done;
    if (open) return item;
  }
  const next = nextLab(outline, {
    lessonId: last.lessonId,
    assignmentId: last.assignmentId,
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
