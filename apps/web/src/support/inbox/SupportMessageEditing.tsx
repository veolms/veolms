import { useEffect, useRef, type KeyboardEvent } from "react";

import { SupportComposer } from "../SupportComposer";
import { useAccountKey } from "../../learning/keptWriting";
import { readKeptWords, useSupportDraft } from "../useSupportDraft";

/** The writing cursor in the text's colour: the editor's own is violet in every theme. */
export const editorCursorClasses =
  "[&_.atomic-cm-editor]:[--atomic-editor-accent-bright:var(--text)]!";

const useEditKey = (messageId: string) =>
  useAccountKey(`veolms-support-edit-${messageId}`);

/** Whether an edit of this message waits half made: it opens again. */
export function useEditWaiting(messageId: string): boolean {
  return readKeptWords(useEditKey(messageId)) !== null;
}

/**
 * For a message's card: back from its edit or its question, whose buttons are
 * gone, the keyboard is on its menu again.
 */
export function useBackToMenu(mode: "view" | "edit" | "delete") {
  const card = useRef<HTMLLIElement>(null);
  const before = useRef(mode);
  useEffect(() => {
    if (
      mode === "view" &&
      before.current !== "view" &&
      document.activeElement === document.body
    )
      card.current
        ?.querySelector<HTMLElement>("[aria-haspopup=menu]")
        ?.focus({ preventScroll: true });
    before.current = mode;
  }, [mode]);
  return card;
}

/**
 * Edits a sent message in the composer it was written in, prefilled. Text
 * only: its files stay as they are. Esc cancels; Enter saves and
 * Shift+Enter adds a line, as in the box it was written in. Half made it
 * waits, also through a reload, until it is saved or cancelled.
 */
export function SupportMessageEditor({
  messageId,
  content,
  label,
  note = false,
  saving,
  onSave,
  onClose,
}: {
  messageId: string;
  content: string;
  label: string;
  note?: boolean;
  saving: boolean;
  onSave: (content: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const draft = useSupportDraft(content, undefined, useEditKey(messageId));
  const next = draft.draft.markdown.trim();
  const canSave = draft.hasText && !saving;
  const cancel = () => {
    draft.reset();
    onClose();
  };
  const save = () => {
    if (!canSave) return;
    if (next === content) cancel();
    else
      void draft.clearOnceSent(onSave(next)).then((emptied) => {
        if (emptied) onClose();
      });
  };
  // Capture, so the editor's own Ctrl+Enter (a blank line) never runs.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A letter still being composed (Hindi typing) keeps its own Escape.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      save();
    }
  };
  return (
    <div className="mt-2" onKeyDownCapture={onKeyDown}>
      <SupportComposer
        state={draft}
        documentId={`support-edit-${messageId}`}
        label={label}
        placeholder="Edit message…"
        minHeightClassName="min-h-16"
        autoFocus
        allowAttach={false}
        className={`${editorCursorClasses} ${note ? "ring-amber-400/40" : ""}`}
        onSend={save}
        actions={
          <>
            <button
              type="button"
              onClick={cancel}
              className="h-9 rounded-lg px-3 text-sm font-semibold text-(--text-secondary) hover:bg-(--hover)"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!canSave}
              className={`h-9 rounded-lg px-3 text-sm font-semibold whitespace-nowrap disabled:opacity-50 ${
                note
                  ? "bg-amber-400 text-black hover:bg-amber-300"
                  : "bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)"
              }`}
            >
              {saving ? "Saving…" : "Save"}
              <kbd className="ml-1.5 [font-family:inherit] text-[0.68rem] opacity-70 pointer-coarse:hidden">
                ↵
              </kbd>
            </button>
          </>
        }
      />
    </div>
  );
}

/** The inline "are you sure" under a message that is about to be deleted. */
export function SupportDeleteConfirm({
  title,
  text,
  confirmLabel,
  pending,
  onCancel,
  onConfirm,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const keep = useRef(onCancel);
  keep.current = onCancel;
  const box = useRef<HTMLDivElement>(null);
  // Escape keeps it, wherever the keyboard is; not in a box or a menu, and
  // before the panel would close the report.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "input, textarea, [contenteditable=true], [role=menu], [role=listbox]",
        )
      )
        return;
      // A window opened over it closes first, or another such question that
      // has the keyboard.
      const others = [
        ...document.querySelectorAll("dialog[open], [aria-modal=true]"),
        target?.closest("[role=dialog], [role=alertdialog]"),
      ];
      if (others.some((other) => other && !other.contains(box.current))) return;
      event.preventDefault();
      // Also not to a second question's own listener.
      event.stopImmediatePropagation();
      keep.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  return (
    <div
      ref={box}
      role="alertdialog"
      aria-label={title}
      className="mt-3 flex flex-wrap items-center justify-end gap-2 rounded-lg bg-rose-500/10 px-3 py-2.5"
    >
      <span className="w-full text-[0.8rem] text-(--text-secondary)">
        {text}
      </span>
      <button
        type="button"
        autoFocus
        onClick={onCancel}
        className="h-8 rounded-lg px-3 text-[0.8rem] font-semibold text-(--text-secondary) hover:bg-(--hover)"
      >
        Keep it
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={onConfirm}
        className="h-8 rounded-lg bg-rose-500 px-3 text-[0.8rem] font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
      >
        {pending ? "Deleting…" : confirmLabel}
      </button>
    </div>
  );
}
