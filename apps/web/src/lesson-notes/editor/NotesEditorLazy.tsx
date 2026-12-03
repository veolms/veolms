import { lazy, Suspense } from "react";
import type { NotesEditorProps } from "./NotesEditor";

export { OpenPracticeProvider } from "./OpenPracticeContext";

const NotesEditor = lazy(() => import("./NotesEditor"));

/**
 * A lesson's Notes tab, loaded only when it is opened: the editor
 * (Tiptap and ProseMirror) is never in the course editor's first bundle.
 */
export function NotesEditorLazy(props: NotesEditorProps) {
  return (
    <Suspense
      fallback={
        <div
          className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
          aria-hidden="true"
        />
      }
    >
      <NotesEditor {...props} />
    </Suspense>
  );
}
