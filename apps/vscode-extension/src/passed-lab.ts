import type { EditorOutline } from "@veolms/contracts";

import { id } from "./flavour.ts";

/** Get started's last step: told once a lab is known to be passed, and remembered on this computer. */
export function createPassedLab(
  memento: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
  },
  tell: () => void,
) {
  const KEY = id("passedLab");
  if (memento.get(KEY)) tell();
  const remember = () => {
    if (memento.get(KEY)) return;
    void memento.update(KEY, true);
    tell();
  };
  return {
    /** A run's result: all passed only counts as ProCodrr's own verdict (see `reportResult`). */
    result(passed: number, total: number): void {
      if (total > 0 && passed === total) remember();
    },
    /** An outline the learner's account loaded from the site. */
    outline(outline: EditorOutline): void {
      if (
        outline.sections.some((s) =>
          s.lessons.some((l) => l.labs?.some((lab) => lab.done)),
        )
      )
        remember();
    },
  };
}
