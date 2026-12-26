import type { EditorOutline } from "@veolms/contracts";

import { lecturesOf, nextInBar, type BarCourse } from "./labs-list.ts";
import { sha256 } from "./local-fs.ts";
import type { LabArgs } from "./tree-model.ts";

export type LastOpened = {
  kind: "lab" | "quiz" | "notes";
  courseId: string;
  lessonId: string;
  /** The lab's, or the quiz's, assignment. */
  assignmentId?: string;
  title: string;
  at: number;
};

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
      // Only a lab: notes or a quiz must not take Continue and "You're here" off it.
      if (item.kind !== "lab") return;
      await memento.update(key(site, account), { ...item, at: now() });
    },
  };
}

export type ContinueAction = { command: "openLab"; args: LabArgs };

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
  /** The courses of the labs list on the left, with their labs. */
  bar(): Promise<BarCourse[]>;
  /** `fresh` skips the remembered copy: the click must see a lock that came after the list was drawn. */
  outline(
    site: string,
    courseId: string,
    fresh?: boolean,
  ): Promise<EditorOutline>;
}

/** Continue offers labs that run in VS Code. A click drops its answer if the signed-in account changed while reading. */
export function createContinue(deps: ContinueDeps) {
  return {
    /** The last opened lab while it is unfinished, else the next one in the labs list. */
    async click(site: string): Promise<ContinueAction | undefined> {
      const account = await deps.who(site);
      if (account === undefined) return undefined;
      const last = deps.last(site, account);
      const lastLab = last?.kind === "lab" ? last.assignmentId : undefined;
      try {
        const courses = await deps.bar();
        const open = (course: BarCourse | undefined, assignmentId?: string) =>
          course?.lectures
            .flatMap((l) => l.labs)
            .find(
              (l) => l.assignmentId === assignmentId && !l.done && !l.online,
            );
        const own = courses.find((c) => c.id === last?.courseId);
        const kept = open(own, lastLab);
        const target = kept
          ? { courseId: own!.id, lab: kept }
          : nextInBar(
              courses,
              last && { courseId: last.courseId, assignmentId: lastLab },
            );
        if (!target) return undefined;
        const { courseId } = target;
        const from = { courseId, assignmentId: target.lab.assignmentId };
        // Read again: a lab locked or passed since the list was drawn does not open.
        const now: BarCourse = {
          ...courses.find((c) => c.id === courseId)!,
          lectures: lecturesOf(await deps.outline(site, courseId, true)),
        };
        const lab = open(now, from.assignmentId) ?? nextInBar([now], from)?.lab;
        if (!lab || (await deps.who(site)) !== account) return undefined;
        return {
          command: "openLab",
          args: {
            site,
            courseId,
            lessonId: lab.lessonId,
            assignmentId: lab.assignmentId,
          },
        };
      } catch {
        return undefined;
      }
    },
    /** What to say when a click found nothing to open. */
    async nothingWords(site: string | undefined): Promise<string> {
      const account = site && (await deps.who(site));
      if (!site || account === undefined) return "Sign in first.";
      const choose = "Choose a lab in the list on the left.";
      const courses = await deps.bar().catch(() => []);
      const labs = courses
        .flatMap((c) => c.lectures.flatMap((l) => l.labs))
        .filter((l) => !l.online);
      return labs.length > 0 && labs.every((l) => l.done)
        ? "There is nothing left to continue."
        : choose;
    },
  };
}
