import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  learnerLessonNoteSchema,
  lessonNoteDocSchema,
  type EditorOutline,
  type LessonNoteDoc,
} from "@veolms/contracts";
import { noteToMarkdown } from "@veolms/lesson-notes";

import { ApiError, WrongAccountError, type Api } from "./api.ts";
import { writeAtomic } from "./lab-suite.ts";
import { courseFolder, lessonFolder } from "./lab-layout.ts";
import { readIfExists, sha256 } from "./local-fs.ts";
import {
  collectCodeBlocks,
  exampleFiles,
  placeExample,
} from "./quiz-examples.ts";
import { quizLinkUri, tryLinkUri, type TryLink } from "./try-link.ts";

export const SAVED_COPY_LINE =
  "Saved copy. Connect to the internet to see the newest notes.";
const SIGN_IN = "Sign in to read these notes.";
const NEEDS_INTERNET = "These notes need the internet the first time.";

export interface NotesDeps {
  api: Pick<Api, "get">;
  /** The account the site is signed in as now, if any. */
  who(site: string): Promise<string | undefined>;
  outline(site: string, courseId: string): Promise<EditorOutline>;
  /** The folder the learner set this course up in on this computer, if any. */
  courseRoot(site: string, courseId: string): string | undefined;
  /** The extension's global storage: saved notes and loose examples go under it. */
  storageRoot: string;
  /** This extension's own address (`vscode://<publisher>.<name>`), for the links in a note. */
  linkBase: string;
  log(line: string): void;
}

export type NotesArgs = Omit<TryLink, "index">;
type Message = { message: string };

/** The lesson's title as a file name for the reading view's tab: nothing a file name cannot hold. */
export function noteFileName(title: string): string {
  const name = [
    ...title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, 60)
    .join("")
    .replace(/[. ]+$/, "");
  return name || "Notes";
}

type Loaded =
  | { account: string; doc: LessonNoteDoc }
  | { account: string; offline: true }
  | Message
  | undefined;

/** A lesson's notes as a Markdown document for the reading view, and the code examples that "Try it" places. */
export function createNotes(deps: NotesDeps) {
  /** Where this account's saved copy of the lesson's notes is, without an extension. */
  const copyBase = (account: string, site: string, lessonId: string) =>
    join(deps.storageRoot, "notes", sha256(`${account}\n${site}\n${lessonId}`));

  /**
   * The notes from the site, as the account that is signed in. Nothing when
   * that account has changed meanwhile: the answer is not theirs to see.
   */
  async function load({
    site,
    courseId,
    lessonId,
  }: NotesArgs): Promise<Loaded> {
    const account = await deps.who(site);
    if (!account) return { message: SIGN_IN };
    const answer = await (async (): Promise<Loaded> => {
      try {
        const note = await deps.api.get(
          site,
          `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/notes`,
          learnerLessonNoteSchema,
          account,
        );
        return { account, doc: note.doc };
      } catch (error) {
        if (error instanceof WrongAccountError) return undefined;
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 404)
          return { message: "This lesson has no notes." };
        // No answer at all: the saved copy.
        if (error.status === 0) return { account, offline: true };
        deps.log(`notes: the site said no — ${error.message}`);
        return { message: "The notes could not be opened." };
      }
    })();
    return (await deps.who(site)) === account ? answer : undefined;
  }

  const render = (args: NotesArgs, doc: LessonNoteDoc): string => {
    const shown = exampleFiles(collectCodeBlocks(doc)).length;
    return noteToMarkdown(doc, {
      // Only the blocks Try it can place get a link.
      tryIt: (index) =>
        index < shown ? tryLinkUri(deps.linkBase, { ...args, index }) : null,
      quiz: () => quizLinkUri(deps.linkBase, args),
    });
  };

  async function readSaved(file: string): Promise<string | undefined> {
    try {
      return await readIfExists(file);
    } catch {
      return undefined;
    }
  }

  /** What the learner sees as the notes' name: the lesson's title, or "Notes" when it is not at hand. */
  async function nameOf({ site, courseId, lessonId }: NotesArgs) {
    try {
      const outline = await deps.outline(site, courseId);
      const lesson = outline.sections
        .flatMap((s) => s.lessons)
        .find((l) => l.id === lessonId);
      return noteFileName(lesson?.title ?? "");
    } catch {
      return noteFileName("");
    }
  }

  /** The notes to show: from the site and saved, else this account's saved copy. */
  async function open(
    args: NotesArgs,
  ): Promise<{ markdown: string; name: string } | Message | undefined> {
    const got = await load(args);
    if (!got || "message" in got) return got;
    const base = copyBase(got.account, args.site, args.lessonId);
    if ("offline" in got) {
      const saved = await readSaved(`${base}.md`);
      return saved === undefined
        ? { message: NEEDS_INTERNET }
        : {
            markdown: `${SAVED_COPY_LINE}\n\n${saved}`,
            name: await nameOf(args),
          };
    }
    const markdown = render(args, got.doc);
    await keep(base, got.doc, markdown);
    return { markdown, name: await nameOf(args) };
  }

  /** The notes themselves, so Try it works offline; the text is what the learner saw. */
  async function keep(
    base: string,
    doc: LessonNoteDoc,
    markdown: string,
  ): Promise<boolean> {
    try {
      await mkdir(dirname(base), { recursive: true });
      await writeAtomic(`${base}.json`, JSON.stringify(doc));
      await writeAtomic(`${base}.md`, markdown);
      return true;
    } catch (error) {
      deps.log(`notes: could not keep a saved copy — ${String(error)}`);
      return false;
    }
  }

  /** Download for offline: the same saved copy `open` keeps, shown to nobody. False when it could not be had or kept. */
  async function save(args: NotesArgs): Promise<boolean> {
    const got = await load(args);
    if (!got || !("doc" in got)) return false;
    return keep(
      copyBase(got.account, args.site, args.lessonId),
      got.doc,
      render(args, got.doc),
    );
  }

  async function savedDoc(base: string): Promise<LessonNoteDoc | undefined> {
    try {
      const parsed = lessonNoteDocSchema.safeParse(
        JSON.parse((await readSaved(`${base}.json`)) ?? ""),
      );
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

  /** Where the lesson's examples go: its folder in the course the learner set up here, else ours. */
  async function exampleFolder({ site, courseId, lessonId }: NotesArgs) {
    const root = deps.courseRoot(site, courseId);
    if (root) {
      try {
        const outline = await deps.outline(site, courseId);
        const lesson = outline.sections
          .flatMap((s) => s.lessons)
          .find((l) => l.id === lessonId);
        if (lesson)
          return {
            base: root,
            segments: [
              courseFolder(outline.course),
              lessonFolder(lesson),
              "examples",
            ],
          };
      } catch {
        // The outline is not at hand: the example goes to our own folder.
      }
    }
    return {
      base: deps.storageRoot,
      segments: ["examples", sha256(site).slice(0, 16), courseId, lessonId],
    };
  }

  // One example at a time: a double click must not race on the same file and marker.
  let placing: Promise<unknown> = Promise.resolve();

  /**
   * "Try it": the code block as a file the learner can run. Never runs it.
   * Nothing when the block is not in the notes.
   */
  async function tryIt(
    link: TryLink,
  ): Promise<{ file: string; folder: string } | Message | undefined> {
    const got = await load(link);
    if (!got || "message" in got) return got;
    const doc =
      "doc" in got
        ? got.doc
        : await savedDoc(copyBase(got.account, link.site, link.lessonId));
    if (!doc) return { message: NEEDS_INTERNET };
    const example = exampleFiles(collectCodeBlocks(doc))[link.index];
    if (!example) return undefined;
    const where = await exampleFolder(link);
    const placed = placing.then(() =>
      placeExample(where.base, where.segments, example.name, example.content),
    );
    placing = placed.catch(() => {});
    return placed;
  }

  return { open, save, tryIt };
}

export type Notes = ReturnType<typeof createNotes>;

/**
 * Reading a note ends a quiz on screen, and the focus mode that quiz set up
 * (as Esc Esc does). A lab's focus mode stays: its notes open beside it.
 */
export async function startReading(deps: {
  endQuiz(): boolean;
  focus: { leave(): Promise<void> };
  log(line: string): void;
}): Promise<void> {
  if (!deps.endQuiz()) return;
  try {
    await deps.focus.leave();
  } catch (error) {
    // The notes still open; leaving put back what it could.
    deps.log(`notes: could not leave focus mode — ${String(error)}`);
  }
}
