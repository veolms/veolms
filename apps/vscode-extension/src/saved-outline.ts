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
  return {
    async readCourses(account, site) {
      return (await read(
        coursesFile(account, site),
        editorCoursesSchema.shape.courses,
      )) as EditorCourse[] | undefined;
    },
    writeCourses: (account, site, courses) =>
      write(coursesFile(account, site), courses),
    readOutline: (account, site, courseId) =>
      read(outlineFile(account, site, courseId), editorOutlineSchema),
    writeOutline: (account, site, courseId, outline) =>
      write(outlineFile(account, site, courseId), outline),
  };
}
