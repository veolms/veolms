import { lazy, Suspense } from "react";
import type { NoteDocEditorProps } from "./NoteDocEditor";

const NoteDocEditor = lazy(() => import("./NoteDocEditor"));

/** Where the notes editor will be, at the composer's height, until it is in. */
export function NoteDocEditorPlaceholder() {
  return (
    <div
      aria-hidden="true"
      className="min-h-34 w-full bg-[color-mix(in_srgb,var(--text)_4%,transparent)] motion-safe:animate-pulse"
    />
  );
}

/**
 * The composer's notes editor, loaded only when a note is written in it:
 * Tiptap and ProseMirror stay out of the comment panel's chunk.
 */
export function NoteDocEditorLazy(props: NoteDocEditorProps) {
  return (
    <Suspense fallback={<NoteDocEditorPlaceholder />}>
      <NoteDocEditor {...props} />
    </Suspense>
  );
}
