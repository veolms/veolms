import { LessonDescriptionEditor } from "../../CourseDescriptionEditor";
import type { LessonDraftState } from "../buildLessonChanges";

/** The lesson field the Description part draws and changes. */
export type LessonDescriptionDraft = Pick<LessonDraftState, "description">;

export interface LessonDescriptionPartProps {
  /** "card": the curriculum's lesson card. "page": the Edit lesson page. */
  layout: "card" | "page";
  lessonId: string;
  draft: LessonDescriptionDraft;
  /** The part always sends the text it holds ("" when empty). */
  onDraftChange: (patch: { description: string }) => void;
  disabled?: boolean;
}

/**
 * A lesson's description editor. Shared by the curriculum's lesson card and
 * the Edit lesson page, where its formatting tools sit on top and the box
 * grows with its text.
 */
export function LessonDescriptionPart({
  layout,
  lessonId,
  draft,
  onDraftChange,
  disabled,
}: LessonDescriptionPartProps) {
  return (
    <div
      data-edit-path={layout === "page" ? "lesson.description" : undefined}
      className={layout === "page" ? "flex w-full flex-1 flex-col" : "contents"}
    >
      <LessonDescriptionEditor
        id={`lesson-description-${lessonId}`}
        disabled={disabled}
        value={draft.description ?? ""}
        onChange={(description) => onDraftChange({ description })}
        placeholder="Add a detailed description of what students will learn in this lesson..."
        maxLength={10000}
        // The page: the tools sit on top and the box grows with the text.
        toolsOnTop={layout === "page"}
        // The page: the box fills the part, and grows past it with long text.
        fill={layout === "page"}
      />
    </div>
  );
}
