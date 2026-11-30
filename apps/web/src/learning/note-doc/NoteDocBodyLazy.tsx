import { lazy, Suspense, type ReactNode } from "react";
import type { NoteDocBodyProps } from "./NoteDocBody";

const NoteDocBody = lazy(() => import("./NoteDocBody"));

/**
 * A note written in the notes editor, its reader loaded only when such a
 * note is on screen: the reader and `lesson-notes.css` stay out of the
 * comment panel's chunk. `fallback` (the note's Markdown digest) shows
 * until the reader is in.
 */
export function NoteDocBodyLazy({
  fallback,
  ...props
}: NoteDocBodyProps & { fallback: ReactNode }) {
  return (
    <Suspense fallback={fallback}>
      <NoteDocBody {...props} />
    </Suspense>
  );
}
