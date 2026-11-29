import type { NoteEditorState } from "./useNoteEditor";

/** What a Notion paste is doing now, and the last thing the editor said. */
export function NotePasteStatus({
  importing,
  message,
}: {
  importing: NoteEditorState["importing"];
  message: string | null;
}) {
  if (!importing && !message) return null;
  return (
    <p role="status" className="text-sm text-(--text-secondary)">
      {importing
        ? importing.total
          ? `Fetching pictures: ${importing.finished} of ${importing.total} done.`
          : "Pasting from Notion…"
        : null}
      {importing && message ? " " : null}
      {message}
    </p>
  );
}
