import { createContext, useContext } from "react";

/** What the builder panel opens: a quiz, or a lab of this lesson. */
export type NoteBuilderTarget =
  | { kind: "quiz"; quizId: string }
  | {
      kind: "lab";
      assignmentId: string;
      /** Known when the lab was just made; otherwise found from the course. */
      exerciseId?: string;
    };

export interface NoteBuilderContextValue {
  /** Opens the builder panel over the notes. */
  open: (target: NoteBuilderTarget) => void;
  /** May make labs on this lesson (the Practice part's coding.manage). */
  canMakeLabs: boolean;
  /** The lesson's title, for a new quiz's title. */
  lessonTitle: string | null;
}

/**
 * The notes editor's builder panel, for the picker's New quiz and New lab.
 * Given by the notes editor session; kept apart so the picker needs nothing
 * from the panel's own code.
 */
const NoteBuilderContext = createContext<NoteBuilderContextValue | null>(null);
export const NoteBuilderProvider = NoteBuilderContext.Provider;
export function useNoteBuilder(): NoteBuilderContextValue | null {
  return useContext(NoteBuilderContext);
}
