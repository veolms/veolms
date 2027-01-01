/**
 * The labs list's "…" menu works on a course, a section or a lesson: it asks
 * which, unless there is only one. Editor-free so it can be tested.
 */

import type { EditorCourse, EditorOutline } from "@veolms/contracts";

import { wayOut } from "./api.ts";
import { sectionItems } from "./offline-pack.ts";
import type { OpenArgs } from "./tree-model.ts";

type Item = { label: string; description?: string };

export function createMenuPicks(deps: {
  site(): string | undefined;
  who(site: string): Promise<string | undefined>;
  courses(site: string): Promise<EditorCourse[]>;
  outline(site: string, courseId: string): Promise<EditorOutline>;
  pick<T extends Item>(items: T[], title: string): PromiseLike<T | undefined>;
  showInfo(message: string): void;
  showError(message: string): void;
}) {
  async function one<T extends Item>(
    items: T[],
    title: string,
    none: string,
  ): Promise<T | undefined> {
    if (items.length === 0) return void deps.showInfo(none);
    return items.length === 1 ? items[0] : deps.pick(items, title);
  }

  async function guarded<T>(
    read: () => Promise<T | undefined>,
  ): Promise<T | undefined> {
    try {
      return await read();
    } catch (error) {
      deps.showError(`Could not load. ${wayOut(error)}`);
      return undefined;
    }
  }

  async function course(
    title: string,
  ): Promise<{ site: string; courseId: string } | undefined> {
    return guarded(async () => {
      const site = deps.site();
      if (!site || (await deps.who(site)) === undefined)
        return void deps.showInfo("Sign in first.");
      const found = await one(
        (await deps.courses(site)).map((c) => ({ label: c.title, id: c.id })),
        title,
        "No courses yet. Find one on the website.",
      );
      return found && { site, courseId: found.id };
    });
  }

  return {
    course,
    /** A section with a lab or a note to download. */
    async section(): Promise<
      { site: string; courseId: string; sectionId: string } | undefined
    > {
      const title = "Download for offline";
      const at = await course(title);
      if (!at) return undefined;
      return guarded(async () => {
        const outline = await deps.outline(at.site, at.courseId);
        const found = await one(
          outline.sections
            .filter((s) => {
              const items = sectionItems(outline, s.id);
              return items.labs.length + items.notes.length > 0;
            })
            .map((s) => ({ label: s.title, id: s.id })),
          title,
          "This course has no labs or notes to download.",
        );
        return found && { ...at, sectionId: found.id };
      });
    },
    /** A lesson whose notes can be read. */
    async notes(): Promise<OpenArgs | undefined> {
      const title = "Read lesson notes";
      const at = await course(title);
      if (!at) return undefined;
      return guarded(async () => {
        const outline = await deps.outline(at.site, at.courseId);
        const found = await one(
          outline.sections.flatMap((section) =>
            section.lessons
              .filter((l) => l.hasNotes && !l.locked)
              .map((l) => ({
                label: l.title,
                description: section.title,
                id: l.id,
              })),
          ),
          title,
          "This course has no notes yet.",
        );
        return found && { ...at, lessonId: found.id, kind: "notes" as const };
      });
    },
  };
}
