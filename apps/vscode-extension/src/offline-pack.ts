import type { EditorOutline } from "@veolms/contracts";

import { labLocations, type LabLocation } from "./lab-layout.ts";

export interface SectionItems {
  labs: LabLocation[];
  notes: { lessonId: string; title: string }[];
}

/** What a section's download covers: unlocked lessons only, local labs, lessons with notes. Quizzes stay online. */
export function sectionItems(
  outline: EditorOutline,
  sectionId: string,
): SectionItems {
  const lessons =
    outline.sections.find((s) => s.id === sectionId)?.lessons ?? [];
  const open = new Set(lessons.filter((l) => !l.locked).map((l) => l.id));
  return {
    labs: [...labLocations(outline).values()].filter((l) =>
      open.has(l.lesson.id),
    ),
    notes: lessons
      .filter((l) => open.has(l.id) && l.hasNotes)
      .map((l) => ({ lessonId: l.id, title: l.title })),
  };
}

export interface PackDeps {
  ensureLab(location: LabLocation): Promise<unknown>;
  prefetchSuite(assignmentId: string): Promise<boolean>;
  sealingKey(): Promise<unknown>;
  saveNotes(lessonId: string): Promise<boolean>;
  saveOutline(): Promise<void>;
  report?(message: string): void;
  cancelled?(): boolean;
  /** False once another account is signed in: nothing more is saved. */
  sameAccount?(): Promise<boolean>;
}

export interface PackResult {
  labs: number;
  notes: number;
  failed: string[];
  stopped: boolean;
}

/** One item at a time; one that fails is listed by title and skipped. Never throws. */
export async function downloadSection(
  deps: PackDeps,
  items: SectionItems,
): Promise<PackResult> {
  const result: PackResult = { labs: 0, notes: 0, failed: [], stopped: false };
  const total = items.labs.length + items.notes.length;
  let n = 0;
  /** Saves one item; false when it was not saved (listed as failed, or the whole download stopped). */
  const step = async (
    title: string,
    work: () => Promise<boolean | void>,
  ): Promise<boolean> => {
    // Before every item, so a cancel or an account switch ends it at once.
    if (deps.cancelled?.() || (await deps.sameAccount?.()) === false)
      result.stopped = true;
    if (result.stopped) return false;
    deps.report?.(`${++n} of ${total}`);
    try {
      if ((await work()) !== false) return true;
    } catch {
      // listed below, like a refusal
    }
    result.failed.push(title);
    return false;
  };
  for (const location of items.labs)
    if (
      await step(location.lab.title, async () => {
        await deps.ensureLab(location);
        return deps.prefetchSuite(location.assignmentId);
      })
    )
      result.labs++;
  await deps.sealingKey().catch(() => {});
  for (const note of items.notes)
    if (await step(note.title, () => deps.saveNotes(note.lessonId)))
      result.notes++;
  // The saved list is per account: a switch means it is not ours to file.
  if ((await deps.sameAccount?.()) === false) result.stopped = true;
  else await deps.saveOutline().catch(() => {});
  return result;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function downloadLine(result: PackResult): string {
  if (result.stopped)
    return "Download stopped. Press Download for offline again to finish.";
  if (result.failed.length)
    return `Could not download ${count(result.failed.length, "item")}`;
  return `Saved for offline · ${count(result.labs, "lab")}, ${count(result.notes, "note")}`;
}

/** Results of the last downloads, shown on the section rows: only the signed-in account's. */
export function createDownloadNotes() {
  const bySite = new Map<
    string,
    { account: string; results: Map<string, PackResult> }
  >();
  return {
    set(site: string, account: string, sectionId: string, result: PackResult) {
      let entry = bySite.get(site);
      if (entry?.account !== account) {
        entry = { account, results: new Map() };
        bySite.set(site, entry);
      }
      entry.results.set(sectionId, result);
    },
    get: (site: string, sectionId: string) =>
      bySite.get(site)?.results.get(sectionId),
    /** Another account (or nobody) is signed in to the site: the old results go. */
    accountChanged: (site: string) => void bySite.delete(site),
  };
}

/** After a reload: a download or a lab goes on only for the account that asked. */
export async function resumeSection(
  action: { site: string; account: string },
  who: (site: string) => Promise<string | undefined>,
): Promise<boolean> {
  return (await who(action.site)) === action.account;
}
