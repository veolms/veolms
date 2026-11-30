import { lessonNoteDocSchema, type LessonNoteDoc } from "@veolms/contracts";
import { LESSON_NOTE_MAX_DEPTH, noteByteSize, noteDocDepth } from "./doc.ts";

export type NoteDocProblem = "too-deep" | "missing" | "too-large" | "invalid";

export type NoteDocCheck =
  | { ok: true; doc: LessonNoteDoc }
  | {
      ok: false;
      problem: NoteDocProblem;
      issues: { path: string; message: string }[];
    };

/**
 * Checks an untrusted note document, in this order so that a hostile one
 * never reaches a recursive step unchecked: nesting depth, present, size
 * (`maxBytes` of UTF-8 JSON), then the schema. Never throws.
 */
export function checkNoteDoc(input: unknown, maxBytes: number): NoteDocCheck {
  const refuse = (
    problem: NoteDocProblem,
    issues: { path: string; message: string }[] = [],
  ): NoteDocCheck => ({ ok: false, problem, issues });
  if (noteDocDepth(input) > LESSON_NOTE_MAX_DEPTH) return refuse("too-deep");
  if (input === undefined) return refuse("missing");
  if (noteByteSize(input as LessonNoteDoc) > maxBytes) {
    return refuse("too-large");
  }
  const parsed = lessonNoteDocSchema.safeParse(input);
  if (!parsed.success) {
    return refuse(
      "invalid",
      parsed.error.issues.slice(0, 20).map((issue) => ({
        path: `/${issue.path.map(String).join("/")}`,
        message: issue.message,
      })),
    );
  }
  return { ok: true, doc: parsed.data };
}
