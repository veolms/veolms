import { useEffect, useState } from "react";
import type { EditableQuestion } from "./quizAuthoringModel";
import type { QuizAuthoring } from "./useQuizAuthoring";

/**
 * The open question's explanation block: whether it is shown, and the
 * "Undo" of one just removed. Shared by the inline editor and the phone's
 * full-screen one, so both keep the same rules.
 */
export function useQuestionExplanation(
  authoring: QuizAuthoring,
  question: EditableQuestion,
  partLook: boolean,
) {
  const [showExplanation, setShowExplanation] = useState(
    () => !partLook || Boolean(authoring.explanation.trim()),
  );
  const explanationOpen =
    showExplanation || Boolean(authoring.explanation.trim());
  // The text of an explanation just removed, kept for "Undo". It lasts 8
  // seconds, or until this question is closed (its save), whichever is
  // first: the editor unmounts then.
  const [removedExplanation, setRemovedExplanation] = useState<string | null>(
    null,
  );
  // Another question opened in this same editor: the Undo of the last one
  // ends, and the explanation block follows the new question. Adjusted while
  // rendering (not by a key at the call sites, which would remount the editor
  // and drop its focus and scroll). The 8 s timer below stops with the state.
  const [shownQuestionId, setShownQuestionId] = useState(question.id);
  if (shownQuestionId !== question.id) {
    setShownQuestionId(question.id);
    setRemovedExplanation(null);
    // The new question's own explanation: the authoring state may still
    // hold the last question's text in this render.
    setShowExplanation(!partLook || Boolean(question.explanation?.trim()));
  }
  useEffect(() => {
    // One Save page: Undo at the top does this, no timed message here.
    if (authoring.saveMode === "page" || removedExplanation === null) return;
    const timer = window.setTimeout(() => setRemovedExplanation(null), 8000);
    return () => window.clearTimeout(timer);
  }, [authoring.saveMode, removedExplanation]);

  const removeExplanation = () => {
    const text = authoring.explanation;
    authoring.setExplanation("");
    setShowExplanation(false);
    if (authoring.saveMode !== "page") {
      // An explanation that was empty just closes, with no message.
      setRemovedExplanation(text.trim() ? text : null);
    }
    authoring.scheduleAutoSaveQuestion(
      undefined,
      undefined,
      undefined,
      undefined,
      "",
    );
  };
  const undoRemoveExplanation = () => {
    if (removedExplanation === null) return;
    authoring.setExplanation(removedExplanation);
    authoring.scheduleAutoSaveQuestion(
      undefined,
      undefined,
      undefined,
      undefined,
      removedExplanation,
    );
    setShowExplanation(true);
    setRemovedExplanation(null);
  };
  /** "Add explanation": shows the block (and ends the Undo of the last one). */
  const showExplanationBlock = () => {
    setRemovedExplanation(null);
    setShowExplanation(true);
  };

  return {
    explanationOpen,
    removedExplanation,
    /** A new explanation from an AI rewrite ends the Undo. */
    endUndo: () => setRemovedExplanation(null),
    showExplanationBlock,
    removeExplanation,
    undoRemoveExplanation,
  };
}

/** The points field as typed: digits and one dot, no leading zeros. */
export function changePointsInput(authoring: QuizAuthoring, typed: string) {
  let raw = typed;
  if (raw !== "" && !/^\d*\.?\d*$/.test(raw)) {
    return;
  }
  if (raw.length > 1 && raw.startsWith("0") && !raw.startsWith("0.")) {
    raw = raw.replace(/^0+/, "") || "0";
  }
  authoring.setPointsInput(raw);
  const parsed = parseFloat(raw);
  if (!Number.isNaN(parsed) && parsed > 0) {
    authoring.setPoints(parsed);
    authoring.scheduleAutoSaveQuestion(undefined, undefined, undefined, parsed);
  }
}

/** One Save page: the page's Save sends it; elsewhere it goes out now. */
function saveNow(authoring: QuizAuthoring, points: number) {
  if (authoring.saveMode === "page")
    authoring.scheduleAutoSaveQuestion(undefined, undefined, undefined, points);
  else authoring.flushQuestionSave(undefined, undefined, undefined, points);
}

/** The points field left: an empty or zero entry goes back to what is kept. */
export function commitPointsInput(authoring: QuizAuthoring) {
  const parsed = parseFloat(authoring.pointsInput);
  if (Number.isNaN(parsed) || parsed <= 0) {
    const fallback = authoring.points > 0 ? authoring.points : 1;
    authoring.setPoints(fallback);
    authoring.setPointsInput(String(fallback));
    saveNow(authoring, fallback);
  } else {
    authoring.setPoints(parsed);
    authoring.setPointsInput(String(parsed));
    saveNow(authoring, parsed);
  }
}
