import { dirname, join } from "node:path";

import { editorLabFilesSchema, type EditorOutline } from "@veolms/contracts";

import type { Api } from "./api.ts";
import { labLocations, type LabLocation } from "./lab-layout.ts";
import { isFor, readLabState, writeLabState } from "./lab-state.ts";
import {
  OpenFileError,
  placeFile,
  sha256,
  writeKeepingMine,
} from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";
import { createExamples, type CodeBlock } from "./quiz-examples.ts";

/** The plain words of a failure, for a list shown to the learner. */
export const reason = (error: unknown): string =>
  error instanceof Error ? error.message : "unknown error";

/**
 * Set labs up on disk from the server's starter files. A lab that already has
 * a state file is left to sync (Task 5): nothing is fetched, and only a missing owner is written.
 */
export function createLabSetup({
  api,
}: {
  api: Pick<Api, "get"> & Partial<Pick<Api, "account">>;
}) {
  async function ensureLab(
    site: string,
    root: string,
    location: LabLocation,
    /** Asked as this account: a switch meanwhile throws WrongAccountError and nothing is written. */
    asked?: string,
  ): Promise<{
    folder: string;
    entryFile: string;
    skipped: string[];
    /** Its files came from the site just now: there is nothing to sync yet. */
    made?: boolean;
  }> {
    const account = asked ?? (await api.account?.(site));
    // The first folder that is free or already this lab's. One that holds
    // another lab (a title collision, or another site) or another account's
    // work on this lab is never touched.
    // Checked folder by folder from the root; the probe name is never written.
    const last = location.segments.at(-1)!;
    const parents = location.segments.slice(0, -1);
    let folder = "";
    for (let n = 1; ; n++) {
      folder = dirname(
        await placeFile(root, [
          ...parents,
          n === 1 ? last : `${last}-${n}`,
          "-",
        ]),
      );
      const old = await readLabState(folder);
      if (!old) break;
      if (
        old.site === site &&
        old.assignmentId === location.assignmentId &&
        isFor(old, account)
      ) {
        // A folder from an older version belongs to the first account that opens
        // it, from here on: offline too, and before any sync is tried or retried.
        if (old.account === undefined && account !== undefined)
          // Best effort: a lab that is on disk always opens.
          await writeLabState(folder, { ...old, account }).catch(() => {});
        return { folder, entryFile: join(folder, old.entry), skipped: [] };
      }
    }
    const skipped: string[] = [];

    const data = await api.get(
      site,
      `/editor/labs/${encodeURIComponent(location.assignmentId)}/files`,
      editorLabFilesSchema,
      account,
    );

    // The web's overlay rule: the draft's text wins, for editable paths only.
    const editable = new Map(data.editable.map((f) => [f.path, f.content]));
    for (const f of data.draft?.files ?? [])
      if (editable.has(f.path)) editable.set(f.path, f.content);

    const files: Record<string, string> = {};
    const readOnly: Record<string, string> = {};
    const write = async (
      path: string,
      content: string,
      hashes: Record<string, string>,
    ) => {
      try {
        const file = await placeFile(folder, checkRelativePath(path));
        await writeKeepingMine(file, content);
        hashes[path] = sha256(content);
      } catch (error) {
        if (!(error instanceof OpenFileError)) throw error;
        skipped.push(path);
      }
    };
    for (const [path, content] of editable) await write(path, content, files);
    for (const f of data.readOnly) await write(f.path, f.content, readOnly);

    // No state without the main file: a state would stop every later retry.
    // A read-only starter file is a fine entry; a hidden or unsafe one is not.
    if (
      !Object.hasOwn(files, data.entry.file) &&
      !Object.hasOwn(readOnly, data.entry.file)
    )
      throw new OpenFileError(
        "This lab's main file could not be set up safely.",
      );

    await writeLabState(folder, {
      site,
      courseId: data.courseId,
      lessonId: location.lesson.id,
      assignmentId: data.assignmentId,
      versionId: data.versionId,
      kind: data.kind,
      entry: data.entry.file,
      syncedAt: data.draft?.updatedAt ?? null,
      files,
      readOnly,
      account,
    });
    return {
      folder,
      entryFile: join(folder, data.entry.file),
      skipped,
      made: true,
    };
  }

  const ensureExamples = createExamples({ api });

  /**
   * Labs first, then each quiz lesson's code examples. The examples are best
   * effort: one that fails is reported in `skipped`, the rest carry on. `report`
   * says what is being done; `cancelled` is asked before each item, and
   * `stopped` tells that setup ended early (what is written stays).
   */
  async function setupCourse(
    site: string,
    root: string,
    outline: EditorOutline,
    progress: { report?(message: string): void; cancelled?(): boolean } = {},
  ): Promise<{
    labs: number;
    examples: number;
    skipped: string[];
    stopped: boolean;
  }> {
    const skipped: string[] = [];
    const out = (stopped: boolean, labs: number, examples: number) => ({
      labs,
      examples,
      skipped,
      stopped,
    });
    const locations = [...labLocations(outline).values()];
    let labs = 0;
    for (const location of locations) {
      if (progress.cancelled?.()) return out(true, labs, 0);
      progress.report?.(`Lab ${labs + 1} of ${locations.length}`);
      // One lab that cannot be set up must not stop the labs after it.
      try {
        skipped.push(...(await ensureLab(site, root, location)).skipped);
        labs++;
      } catch (error) {
        skipped.push(
          `${location.lab.title}: could not be set up (${reason(error)})`,
        );
      }
    }
    // Each quiz lesson gets the code examples of its notes.
    const quizzes = outline.sections.flatMap((section) =>
      section.lessons
        .filter((lesson) => !lesson.locked && lesson.quizAssignmentId)
        .map((lesson) => ({ lessons: section.lessons, lesson })),
    );
    const notesCache = new Map<string, CodeBlock[]>();
    let examples = 0;
    let done = 0;
    for (const { lessons, lesson } of quizzes) {
      if (progress.cancelled?.()) return out(true, labs, examples);
      progress.report?.(`Code examples ${++done} of ${quizzes.length}`);
      try {
        if (
          await ensureExamples(
            site,
            root,
            outline.course,
            lessons,
            lesson,
            notesCache,
          )
        )
          examples++;
      } catch {
        skipped.push(`${lesson.title}: code examples could not be fetched`);
      }
    }
    return out(false, labs, examples);
  }

  return { ensureLab, setupCourse, ensureExamples };
}
