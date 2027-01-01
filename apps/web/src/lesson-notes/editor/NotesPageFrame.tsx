import type { ReactNode } from "react";
import { PartFrame } from "../../components/lesson-editor/PartFrame";

/**
 * What the Edit lesson page gives the notes: the Notes part header, and
 * the "This note" panel's id and whether it is open (the page remembers it).
 */
export interface NotesPageChrome {
  /** The Notes part header, with the note's own actions (its state and "Publish note") when ready. */
  header: (noteActions?: ReactNode) => ReactNode;
  panelId: string;
  panelOpen: boolean;
  /** Closing first blurs a focused field in the panel, so it keeps what was typed. */
  onPanelOpenChange: (open: boolean) => void;
  /** Focuses the part header's button for the panel. */
  focusPanelToggle: () => void;
}

/** The padding every part's work area has on the Edit lesson page. */
export const NOTES_PAGE_BODY =
  "flex min-h-full flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8";

/** The same on a phone, and in a column as narrow as one. */
export const NARROW_NOTES_PAGE_BODY =
  "flex min-h-full flex-col gap-4 px-4 py-5";

/**
 * The Notes part's frame while the notes are not ready (loading, or could
 * not be opened): the part header stays above them. Without page chrome
 * (the curriculum card) it is just the content.
 */
export function NotesPageFrame({
  chrome,
  children,
}: {
  chrome: NotesPageChrome | undefined;
  children: ReactNode;
}) {
  if (!chrome) return <>{children}</>;
  return (
    <PartFrame header={chrome.header()}>
      <div className={NOTES_PAGE_BODY}>{children}</div>
    </PartFrame>
  );
}
