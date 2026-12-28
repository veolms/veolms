import * as vscode from "vscode";

import { FLAVOUR } from "./flavour.ts";
import type { LastOpened } from "./last-opened.ts";
import { OpenFileError } from "./local-fs.ts";
import { startReading, type Notes } from "./notes.ts";
import type { OpenArgs } from "./tree-model.ts";
import type { TryLink } from "./try-link.ts";

/** Serves a lesson's notes as a Markdown document for the reading view. */
export const NOTES_SCHEME = `${FLAVOUR.name}-notes`;

export interface NotesViewDeps {
  notes: Pick<Notes, "open" | "tryIt">;
  focus: { leave(): Promise<void> };
  /** A quiz on screen ends when a note is read: the strip and the reading view are not shared. True when one was on screen. */
  endQuiz(): boolean;
  /** A folder of code examples was made: Run works for its files. */
  registerExamples(folder: string): void;
  showInfo(message: string): void;
  showError(message: string): void;
  log(line: string): void;
  /** Notes were opened: remembered so Continue can offer them. */
  opened?(site: string, account: string, item: Omit<LastOpened, "at">): void;
  /** The account signed in to the site now. */
  who?(site: string): Promise<string | undefined>;
}

/** A lesson's notes in VS Code's own reading view, with "Try it" on each code example. */
export function createNotesView(deps: NotesViewDeps) {
  const docs = new Map<string, string>(); // document path -> text
  const changed = new vscode.EventEmitter<vscode.Uri>();

  async function openNotes(args: OpenArgs): Promise<void> {
    if (args.kind !== "notes") return;
    const account = await deps.who?.(args.site);
    try {
      const out = await deps.notes.open(args);
      if (!out) return;
      if ("message" in out) return deps.showInfo(out.message);
      // The tab is named after its last part: the lesson's title. The lesson's id keeps two lessons apart.
      const uri = vscode.Uri.from({
        scheme: NOTES_SCHEME,
        path: `/${args.lessonId}/${out.name}.md`,
        query: new URLSearchParams({
          site: args.site,
          course: args.courseId,
        }).toString(),
      });
      docs.set(uri.path, out.markdown);
      // A preview that is already open shows the new text.
      changed.fire(uri);
      await startReading(deps);
      await vscode.commands.executeCommand("markdown.showPreview", uri);
      if (account)
        deps.opened?.(args.site, account, {
          kind: "notes",
          courseId: args.courseId,
          lessonId: args.lessonId,
          title: out.name,
        });
    } catch (error) {
      deps.log(`notes: could not open — ${String(error)}`);
      deps.showError("The notes could not be opened.");
    }
  }

  /** A notes tab that VS Code brought back after a restart: its address says which notes to read again. */
  async function readAgain(uri: vscode.Uri): Promise<string> {
    const query = new URLSearchParams(uri.query);
    const site = query.get("site");
    const courseId = query.get("course");
    const lessonId = uri.path.split("/")[1];
    if (!site || !courseId || !lessonId) return "";
    try {
      const out = await deps.notes.open({ site, courseId, lessonId });
      if (!out) return "";
      if ("message" in out) return out.message;
      docs.set(uri.path, out.markdown);
      return out.markdown;
    } catch (error) {
      deps.log(`notes: could not read again — ${String(error)}`);
      return "The notes could not be opened.";
    }
  }

  /** Puts the example in a file and opens it beside the notes. It is never run from here. */
  async function tryIt(link: TryLink): Promise<void> {
    try {
      const out = await deps.notes.tryIt(link);
      if (!out) return;
      if ("message" in out) return deps.showInfo(out.message);
      deps.registerExamples(out.folder);
      await vscode.window.showTextDocument(vscode.Uri.file(out.file), {
        viewColumn: vscode.ViewColumn.Beside,
        preview: false,
      });
    } catch (error) {
      deps.log(`notes: Try it did not work — ${String(error)}`);
      deps.showError(
        error instanceof OpenFileError
          ? error.message
          : "The example could not be opened.",
      );
    }
  }

  return {
    openNotes,
    tryIt,
    register(): vscode.Disposable {
      return vscode.Disposable.from(
        changed,
        vscode.workspace.registerTextDocumentContentProvider(NOTES_SCHEME, {
          onDidChange: changed.event,
          provideTextDocumentContent: (uri) =>
            docs.get(uri.path) ?? readAgain(uri),
        }),
      );
    },
  };
}

export type NotesView = ReturnType<typeof createNotesView>;
