import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { learnerLessonNoteSchema, type EditorCourse } from "@veolms/contracts";
import { z } from "zod";

import { ApiError, type Api } from "./api.ts";
import {
  courseFolder,
  folderName,
  lessonFolder,
  META_DIR,
  type Lesson,
} from "./lab-layout.ts";
import { runCommand } from "./lab-run.ts";
import { placeFile, readIfExists, sha256 } from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";

export type CodeBlock = {
  language: string;
  code: string;
  fileName?: string;
  caption?: string;
};

const MAX_DEPTH = 50;
// The notes contract allows 80 characters for a file name.
const MAX_NAME = 80;
// Two-digit positions: more examples than this are left out.
const MAX_EXAMPLES = 99;
export const EXAMPLES_MARKER = "examples.json";

/** Every code block of a notes document, in document order, wherever it is nested. */
export function collectCodeBlocks(doc: unknown): CodeBlock[] {
  const found: CodeBlock[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_DEPTH || typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1));
    const o = node as Record<string, unknown>;
    if (o.type === "code" && typeof o.code === "string") {
      if (o.code.trim() === "") return;
      // The notes keep a caption as inline text pieces.
      const caption = (
        typeof o.caption === "string"
          ? o.caption
          : Array.isArray(o.caption)
            ? o.caption
                .map((p) => (typeof p?.text === "string" ? p.text : ""))
                .join("")
            : ""
      )
        .replace(/\s+/g, " ")
        .trim();
      found.push({
        language: typeof o.language === "string" ? o.language : "",
        code: o.code,
        ...(typeof o.fileName === "string" && { fileName: o.fileName }),
        ...(caption && { caption }),
      });
      return;
    }
    for (const value of Object.values(o)) walk(value, depth + 1);
  };
  walk(doc, 0);
  return found;
}

const EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".json",
  ".sh",
  ".txt",
]);
const SCRIPTS = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
const LANGUAGE_EXTENSION: Record<string, string> = {
  javascript: ".js",
  js: ".js",
  typescript: ".ts",
  ts: ".ts",
  json: ".json",
  bash: ".sh",
  shell: ".sh",
  sh: ".sh",
};

/** The file name without its extension, and the extension when it is one examples use. */
function splitName(fileName: string): { stem: string; ext?: string } {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot).toLowerCase() : undefined;
  return ext && EXTENSIONS.has(ext)
    ? { stem: fileName.slice(0, dot), ext }
    : { stem: fileName };
}

const extensionOf = (block: CodeBlock): string =>
  (block.fileName && splitName(block.fileName).ext) ||
  LANGUAGE_EXTENSION[block.language.toLowerCase()] ||
  ".txt";

/** The block's own name when it is one safe segment with an extension examples use; else undefined. */
function ownName(fileName: string | undefined): string | undefined {
  if (!fileName || fileName.length > MAX_NAME) return undefined;
  try {
    const segments = checkRelativePath(fileName);
    // Run refuses what runCommand refuses (a leading dash, say), so such a name is not used.
    return segments.length === 1 &&
      splitName(fileName).ext &&
      runCommand(fileName)
      ? fileName
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The block's own name when it is safe and not yet in `taken` (lower-cased
 * names already used in the folder); else `NN-<stem>.<ext>`, made unique too.
 * The chosen name is added to `taken`.
 */
export function exampleFileName(
  index: number,
  block: CodeBlock,
  taken: Set<string> = new Set(),
): string {
  const free = (name: string) => !taken.has(name.toLowerCase());
  let name = ownName(block.fileName);
  if (name === undefined || !free(name)) {
    const stem = folderName(splitName(block.fileName ?? "").stem, "example");
    const ext = extensionOf(block);
    const base = `${String(index).padStart(2, "0")}-${stem}`;
    name = `${base}${ext}`;
    for (let n = 2; !free(name); n++) name = `${base}-${n}${ext}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** The code, with its caption as a first comment line for scripts. */
export function exampleContent(block: CodeBlock): string {
  const caption = block.caption?.replace(/\s+/g, " ").trim();
  return caption && SCRIPTS.has(extensionOf(block))
    ? `// ${caption}\n${block.code}`
    : block.code;
}

/**
 * The lessons whose notes feed this quiz's examples: its own notes, else the
 * earlier lessons of the section with notes, back to (not including) the
 * nearest earlier lesson with a quiz. `lessons` is that one section.
 */
export function exampleSources(
  lessons: Lesson[],
  quizLessonId: string,
): string[] {
  const at = lessons.findIndex((l) => l.id === quizLessonId);
  if (at < 0) return [];
  if (lessons[at]!.hasNotes) return [quizLessonId];
  const found: string[] = [];
  for (let i = at - 1; i >= 0; i--) {
    const lesson = lessons[i]!;
    if (lesson.quizAssignmentId) break;
    if (lesson.hasNotes && !lesson.locked) found.unshift(lesson.id);
  }
  return found;
}

const markerSchema = z.object({ files: z.record(z.string(), z.string()) });

/** The names and text of the first examples of `blocks`, each name unique in the folder. */
export function exampleFiles(
  blocks: CodeBlock[],
): { name: string; content: string }[] {
  const taken = new Set<string>();
  return blocks.slice(0, MAX_EXAMPLES).map((block, i) => ({
    name: exampleFileName(i + 1, block, taken),
    content: exampleContent(block),
  }));
}

/** The marker's text as it is on disk, and the hash it holds for each file the extension wrote. */
async function readMarker(markerFile: string) {
  const before = await readIfExists(markerFile);
  let recorded = new Map<string, string>();
  try {
    const parsed = markerSchema.safeParse(JSON.parse(before ?? ""));
    if (parsed.success) recorded = new Map(Object.entries(parsed.data.files));
  } catch {
    // A missing or broken marker records nothing.
  }
  return { before, recorded };
}

async function writeMarker(
  markerFile: string,
  before: string | undefined,
  files: Record<string, string>,
): Promise<void> {
  const text = `${JSON.stringify({ files }, null, 2)}\n`;
  if (text !== before) await writeFile(markerFile, text, "utf8");
}

/**
 * Write one example unless the learner changed it. `record` is the hash to
 * keep in the marker: what was written, or the old one for a file the learner
 * changed (none if the extension never wrote it).
 */
async function putExample(
  file: string,
  content: string,
  recordedHash: string | undefined,
): Promise<{ written: boolean; record: string | undefined }> {
  const current = await readIfExists(file);
  if (current === undefined) {
    // wx: never written through a link that points elsewhere.
    await writeFile(file, content, { encoding: "utf8", flag: "wx" });
    return { written: true, record: sha256(content) };
  }
  if (current === content) return { written: false, record: sha256(content) };
  if (recordedHash === sha256(current)) {
    // Still as the extension wrote it: the notes changed, so follow them.
    await writeFile(file, content, "utf8");
    return { written: true, record: sha256(content) };
  }
  return { written: false, record: recordedHash };
}

/**
 * One example (a note's "Try it") in `<base>/<folder segments>`, under the
 * same marker rules as `ensureExamples`: a file the learner changed is kept as
 * it is, and the marker keeps what it knew of the folder's other files.
 */
export async function placeExample(
  base: string,
  folderSegments: string[],
  name: string,
  content: string,
): Promise<{ file: string; folder: string }> {
  const markerFile = await placeFile(base, [
    ...folderSegments,
    META_DIR,
    EXAMPLES_MARKER,
  ]);
  const folder = dirname(dirname(markerFile));
  const { before, recorded } = await readMarker(markerFile);
  const file = await placeFile(folder, [name]);
  const put = await putExample(file, content, recorded.get(name));
  const next = Object.fromEntries(recorded);
  if (put.record !== undefined) next[name] = put.record;
  await writeMarker(markerFile, before, next);
  return { file, folder };
}

/** Write a quiz lesson's code examples as files; learner-edited files are left alone. */
export function createExamples({ api }: { api: Pick<Api, "get"> }) {
  return async function ensureExamples(
    site: string,
    root: string | undefined,
    course: EditorCourse,
    lessons: Lesson[],
    quizLesson: Lesson,
    // One run's notes by lesson id: quizzes share sources, so each is fetched once.
    notesCache?: Map<string, CodeBlock[]>,
  ): Promise<{ folder: string; written: number } | undefined> {
    if (root === undefined) return undefined;
    const blocks: CodeBlock[] = [];
    for (const lessonId of exampleSources(lessons, quizLesson.id)) {
      let found = notesCache?.get(lessonId);
      if (!found) {
        found = [];
        try {
          const note = await api.get(
            site,
            `/courses/${encodeURIComponent(course.id)}/lessons/${encodeURIComponent(lessonId)}/notes`,
            learnerLessonNoteSchema,
          );
          found = collectCodeBlocks(note.doc);
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404)) throw error;
        }
        notesCache?.set(lessonId, found);
      }
      blocks.push(...found);
    }
    if (blocks.length === 0) return undefined;

    const files = exampleFiles(blocks);
    // Makes the folders; the marker's path is never taken from disk.
    const markerFile = await placeFile(root, [
      courseFolder(course),
      lessonFolder(quizLesson),
      "examples",
      META_DIR,
      EXAMPLES_MARKER,
    ]);
    const folder = dirname(dirname(markerFile));
    const { before, recorded } = await readMarker(markerFile);

    const next: Record<string, string> = {};
    let written = 0;
    for (const { name, content } of files) {
      const put = await putExample(
        await placeFile(folder, [name]),
        content,
        recorded.get(name),
      );
      if (put.written) written++;
      if (put.record !== undefined) next[name] = put.record;
    }
    await writeMarker(markerFile, before, next);
    return { folder, written };
  };
}
