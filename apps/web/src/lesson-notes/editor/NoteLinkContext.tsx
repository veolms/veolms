import { useEditorState, type Editor } from "@tiptap/react";
import type { NoteLinks } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useNoteLinks, useRefreshNoteLinks } from "../../services/lesson-notes";

export interface NoteLinkRefs {
  quizIds: string[];
  assignmentIds: string[];
}

/** The quizzes and labs the editor holds, in document order, repeats included. */
export function noteLinkRefsOf(editor: Editor): NoteLinkRefs {
  const refs: NoteLinkRefs = { quizIds: [], assignmentIds: [] };
  editor.state.doc.descendants((node) => {
    if (node.type.name === N.quiz && node.attrs.quizId) {
      refs.quizIds.push(String(node.attrs.quizId));
    } else if (node.type.name === N.lab && node.attrs.assignmentId) {
      refs.assignmentIds.push(String(node.attrs.assignmentId));
    }
    return true;
  });
  return refs;
}

/** The quizzes and labs the note holds now (changes as blocks are added). */
export function useNoteLinkRefs(editor: Editor): NoteLinkRefs {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => noteLinkRefsOf(current),
  });
}

export interface NoteLinkContextValue {
  courseId: string;
  lessonId: string;
  refs: NoteLinkRefs;
  /** What blocks each linked quiz and lab; undefined while it loads. */
  links: NoteLinks | undefined;
  failed: boolean;
  /** True only while the answer is on its way (not when nothing was asked). */
  loading: boolean;
  /** Asks the server again (a quiz or lab was edited in the builder panel). */
  refresh: () => void;
}

const NoteLinkContext = createContext<NoteLinkContextValue | null>(null);

/** Asks the server about every quiz and lab in the draft, once for all cards. */
export function NoteLinkProvider({
  editor,
  courseId,
  lessonId,
  children,
}: {
  editor: Editor;
  courseId: string;
  lessonId: string;
  children: ReactNode;
}) {
  const refs = useNoteLinkRefs(editor);
  const query = useNoteLinks(courseId, lessonId, refs);
  const refresh = useRefreshNoteLinks(courseId, lessonId);
  const value = useMemo<NoteLinkContextValue>(
    () => ({
      courseId,
      lessonId,
      refs,
      links: query.data,
      failed: query.isError,
      loading: query.isLoading,
      refresh,
    }),
    [
      courseId,
      lessonId,
      refs,
      query.data,
      query.isError,
      query.isLoading,
      refresh,
    ],
  );
  return (
    <NoteLinkContext.Provider value={value}>
      {children}
    </NoteLinkContext.Provider>
  );
}

export function useNoteLinkContext(): NoteLinkContextValue | null {
  return useContext(NoteLinkContext);
}
