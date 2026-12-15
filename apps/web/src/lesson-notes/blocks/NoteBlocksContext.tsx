import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from "react";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";
import type { NoteHeading } from "@veolms/lesson-notes";

/** What a picture stored as uploaded media is drawn with. */
export interface NoteMediaImageProps {
  mediaId: string;
  alt: string;
  className?: string;
}

/**
 * What the blocks need from whoever shows them. The blocks fetch nothing
 * themselves: the learner's reader and the owner's editor each say where a
 * picture's address comes from (`MediaImage`) and what sits beside a
 * heading (`renderHeadingAction`).
 */
export interface NoteBlocksEnvironment {
  /** Draws a picture stored as media (the reader asks the learner route). */
  MediaImage: ComponentType<NoteMediaImageProps>;
  /** The document's headings, for a table-of-contents block. */
  headings: readonly NoteHeading[];
  /** Shown beside each heading, for example "Copy link". */
  renderHeadingAction?: (heading: { id: string; text: string }) => ReactNode;
  /**
   * Put before each heading's DOM id and its contents link, so two notes
   * on one page (a learner's notes in the comments) never share a heading
   * id. The lesson's own notes have none: their ids are their addresses.
   */
  headingIdPrefix?: string;
  /** Draws a quiz or lab block; the learner's reader fetches what they show. */
  renderLinkBlock?: (block: NoteQuizBlock | NoteLabBlock) => ReactNode;
  /**
   * Set only when the note's top level holds an idea (the ideas look): each
   * idea's number from 1 by id, and how many there are.
   */
  ideas?: { byId: Map<string, number>; total: number };
  /**
   * Opens a picture full screen, from its button in the note. Set only by
   * the read-only reader (`NoteRenderer`): in an editor a click on a
   * picture selects it instead, so there pictures are not buttons.
   */
  openPicture?: (trigger: HTMLElement) => void;
}

function MissingMediaImage({ alt, className }: NoteMediaImageProps) {
  return (
    <span
      role="img"
      aria-label={alt}
      className={`block aspect-video w-full rounded-md bg-(--note-default-bg) ${className ?? ""}`}
    />
  );
}

const NoteBlocksContext = createContext<NoteBlocksEnvironment>({
  MediaImage: MissingMediaImage,
  headings: [],
});

export function NoteBlocksProvider({
  value,
  children,
}: {
  value: NoteBlocksEnvironment;
  children: ReactNode;
}) {
  return (
    <NoteBlocksContext.Provider value={value}>
      {children}
    </NoteBlocksContext.Provider>
  );
}

export function useNoteBlocksEnvironment(): NoteBlocksEnvironment {
  return useContext(NoteBlocksContext);
}

/**
 * Whether the note is drawn in the ideas look, the calm reading look of the
 * notes standard: one text colour and one grey, no tinted boxes, emoji only
 * as small marks at a line's start, code without syntax colours. A note without ideas keeps the old look.
 */
export function useNoteIdeasLook(): boolean {
  return useContext(NoteBlocksContext).ideas !== undefined;
}
