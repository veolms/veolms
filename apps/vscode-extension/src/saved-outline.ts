import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import {
  editorCoursesSchema,
  editorOutlineSchema,
  type EditorCourse,
  type EditorOutline,
} from "@veolms/contracts";
import type { z } from "zod";

import { writeAtomic } from "./lab-suite.ts";
import { readIfExists, sha256 } from "./local-fs.ts";

/** The course list and each course's outline as last read online, kept per account and site. */
export interface SavedOutlines {
  readCourses(
    account: string,
    site: string,
  ): Promise<EditorCourse[] | undefined>;
  writeCourses(
    account: string,
    site: string,
    courses: EditorCourse[],
  ): Promise<void>;
  readOutline(
    account: string,
    site: string,
    courseId: string,
  ): Promise<EditorOutline | undefined>;
  writeOutline(
    account: string,
    site: string,
    courseId: string,
    outline: EditorOutline,
  ): Promise<void>;
  /** Puts one course's newer count into the saved list, so the list is never behind an outline. */
  writeProgress(
    account: string,
    site: string,
    courseId: string,
    progress: NonNullable<EditorCourse["progress"]>,
  ): Promise<void>;
}

export function createSavedOutlines(root: string): SavedOutlines {
  const dir = join(root, "outlines");
  const read = async <S extends z.ZodType>(file: string, schema: S) => {
    const text = await readIfExists(file);
    if (text === undefined) return undefined;
    try {
      const parsed = schema.safeParse(JSON.parse(text));
      return parsed.success ? (parsed.data as z.infer<S>) : undefined;
    } catch {
      return undefined;
    }
  };
  const write = async (file: string, value: unknown) => {
    await mkdir(dir, { recursive: true });
    await writeAtomic(file, JSON.stringify(value));
  };
  const coursesFile = (account: string, site: string) =>
    join(dir, `${sha256(`${account}\n${site}`)}.courses.json`);
  const outlineFile = (account: string, site: string, courseId: string) =>
    join(dir, `${sha256(`${account}\n${site}\n${courseId}`)}.json`);
  const readCourses = async (account: string, site: string) =>
    (await read(
      coursesFile(account, site),
      editorCoursesSchema.shape.courses,
    )) as EditorCourse[] | undefined;
  // One write at a time, in the order asked: writeProgress reads the list first, and an older outline must not land last.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (job: () => Promise<void>): Promise<void> => {
    const mine = last.then(job, job);
    last = mine;
    return mine;
  };
  return {
    readCourses,
    writeCourses: (account, site, courses) =>
      inTurn(() => write(coursesFile(account, site), courses)),
    writeProgress: (account, site, courseId, progress) =>
      inTurn(async () => {
        const list = await readCourses(account, site);
        const row = list?.find((c) => c.id === courseId);
        // A list from a server that sends no progress stays as it was sent.
        if (!row?.progress) return;
        row.progress = progress;
        await write(coursesFile(account, site), list);
      }),
    readOutline: (account, site, courseId) =>
      read(outlineFile(account, site, courseId), editorOutlineSchema),
    writeOutline: (account, site, courseId, outline) =>
      inTurn(() => write(outlineFile(account, site, courseId), outline)),
  };
}
