import { redoDepth, undoDepth } from "@tiptap/pm/history";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { usePageHistory, type HistoryThing } from "../../editing/history";
import { INTERNAL_CHANGE } from "./useNotesSaving";

/**
 * Connects TipTap's own undo stack to the tab-wide editor history so prose
 * edits push "Notes" steps and Ctrl/Cmd+Z / Redo drive `editor.commands`.
 */
export function useNotesHistoryBridge({
  editor,
  thing,
  disabled = false,
}: {
  editor: Editor | null;
  /** These notes, scoped by lesson: `notes:<lessonId>`. */
  thing: HistoryThing;
  disabled?: boolean;
}) {
  const { push } = usePageHistory();
  const pushRef = useRef(push);
  pushRef.current = push;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const thingRef = useRef(thing);
  thingRef.current = thing;

  useEffect(() => {
    if (!editor) return undefined;
    let lastUndoDepth = undoDepth(editor.state);
    let applyingFromHistory = false;

    /** False when the editor is gone or the step changed nothing. */
    const runHistoryCommand = (kind: "undo" | "redo"): boolean => {
      if (editor.isDestroyed) return false;
      const depth =
        kind === "undo" ? undoDepth(editor.state) : redoDepth(editor.state);
      if (depth === 0) return false;
      const before = editor.state.doc;
      applyingFromHistory = true;
      try {
        if (kind === "undo") editor.commands.undo();
        else editor.commands.redo();
        lastUndoDepth = undoDepth(editor.state);
      } finally {
        applyingFromHistory = false;
      }
      // Typing from before the whole note was replaced (a delete, Bring
      // back, a save that reshaped it) maps to nothing: not done, so the
      // page's Undo says so and goes on.
      return !editor.state.doc.eq(before);
    };

    const onTransaction = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; getMeta: (key: string) => unknown };
    }) => {
      const nextDepth = undoDepth(editor.state);
      const prevDepth = lastUndoDepth;
      lastUndoDepth = nextDepth;

      if (applyingFromHistory || disabledRef.current) return;
      if (!transaction.docChanged || transaction.getMeta(INTERNAL_CHANGE)) {
        return;
      }
      if (nextDepth > prevDepth) {
        pushRef.current({
          label: "Notes",
          part: "notes",
          path: "notes.doc",
          thing: thingRef.current,
          kind: "notes",
          undo: () => runHistoryCommand("undo"),
          redo: () => runHistoryCommand("redo"),
        });
      }
    };

    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor]);
}
