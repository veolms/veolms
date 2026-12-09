import { lazy, Suspense } from "react";
import type { NotesEditorProps } from "./NotesEditor";
import { NotesPageFrame } from "./NotesPageFrame";

export { OpenPracticeProvider } from "./OpenPracticeContext";

const NotesEditor = lazy(() => import("./NotesEditor"));

/**
 * The Edit lesson page's Notes part, loaded only when it is opened: the
 * editor (Tiptap and ProseMirror) is never in the page's first bundle.
 */
export function NotesEditorLazy(props: NotesEditorProps) {
  return (
    <Suspense
      fallback={
        <NotesPageFrame chrome={props.pageChrome}>
          <div
            className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
            aria-hidden="true"
          />
        </NotesPageFrame>
      }
    >
      <NotesEditor {...props} />
    </Suspense>
  );
}
