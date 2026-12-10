import { useEffect, useMemo } from "react";
import {
  NO_LESSON,
  useEditorDrafts,
  useKeptValue,
  type KeptRecord,
} from "../../editing/drafts";
import {
  LESSON_FIELD_KEPT,
  type LessonPageFields,
} from "../lesson-edit/useLessonEditDraft";
import {
  getLessonInitialState,
  type CurriculumLessonItem,
  type CurriculumSectionItem,
} from "./curriculumItems";

type FieldName = keyof LessonPageFields;

const fieldsOf = (
  lesson: Pick<
    CurriculumLessonItem,
    | "title"
    | "description"
    | "contentType"
    | "isPublished"
    | "isPreview"
    | "readingBody"
  >,
): LessonPageFields => ({
  title: lesson.title,
  description: lesson.description || "",
  // An old quiz lesson keeps its kind as it is.
  contentType: lesson.contentType as LessonPageFields["contentType"],
  isPublished: lesson.isPublished ?? true,
  isPreview: lesson.isPreview ?? false,
  readingBody: lesson.readingBody ?? "",
});

/** A section title's kept-work path. */
export const sectionTitlePath = (sectionId: string) =>
  `section:${sectionId}.title`;

function KeptLessonField<F extends FieldName>({
  name,
  lessonId,
  number,
  value,
  server,
  onChange,
}: {
  name: F;
  lessonId: string;
  number: number;
  value: LessonPageFields[F];
  server: LessonPageFields[F] | undefined;
  onChange: (patch: Partial<LessonPageFields>) => void;
}) {
  const { path, label } = LESSON_FIELD_KEPT[name];
  useKeptValue<LessonPageFields[F]>({
    path,
    // Many lessons on one page: each line says which.
    label: `Lesson ${number}: ${label.toLowerCase()}`,
    value,
    server,
    lessonId,
    apply: (next) =>
      onChange({ [name]: next } as unknown as Partial<LessonPageFields>),
  });
  return null;
}

function KeptLessonCard({
  lesson,
  number,
  hydrated,
  onChange,
}: {
  lesson: CurriculumLessonItem;
  number: number;
  hydrated: boolean;
  onChange: (patch: Partial<LessonPageFields>) => void;
}) {
  const value = fieldsOf(lesson);
  const saved = useMemo(
    () => (hydrated ? fieldsOf(getLessonInitialState(lesson)) : undefined),
    [hydrated, lesson],
  );
  return (Object.keys(LESSON_FIELD_KEPT) as FieldName[]).map((name) => (
    <KeptLessonField
      key={name}
      name={name}
      lessonId={lesson.id}
      number={number}
      value={value[name]}
      server={saved?.[name]}
      onChange={onChange}
    />
  ));
}

/**
 * The curriculum's unsaved work, kept on this computer: each lesson card's
 * fields (the same paths as its Edit lesson page, so either page offers
 * them) and the section titles being typed (`SectionTitleInput`). Opens a
 * section title that has kept work, and moves work of a lesson or section
 * that is gone to the notice's "was deleted" line.
 */
export function KeptCurriculum({
  sections,
  hydrated,
  onLessonChange,
  onEditSectionTitle,
}: {
  sections: readonly CurriculumSectionItem[];
  hydrated: boolean;
  onLessonChange: (
    sectionId: string,
    lessonId: string,
    patch: Partial<LessonPageFields>,
  ) => void;
  onEditSectionTitle: (sectionId: string) => void;
}) {
  const drafts = useEditorDrafts();
  const pending = drafts?.pending;
  const setAside = drafts?.setAside;
  const ready = drafts?.ready ?? false;

  useEffect(() => {
    if (!hydrated || !ready || !pending || !setAside) return;
    const sectionIds = new Set(sections.map((section) => section.id));
    const lessonIds = new Set(
      sections.flatMap((section) => section.lessons.map((lesson) => lesson.id)),
    );
    const gone: KeptRecord[] = [];
    for (const record of pending.values()) {
      if (record.lessonId !== NO_LESSON) {
        if (!lessonIds.has(record.lessonId)) gone.push(record);
        continue;
      }
      if (!record.path.startsWith("section:")) continue;
      const sectionId = record.path.slice("section:".length).split(".")[0]!;
      const section = sections.find((item) => item.id === sectionId);
      if (!sectionIds.has(sectionId)) gone.push(record);
      else if (!section?.isEditingTitle) onEditSectionTitle(sectionId);
    }
    setAside(gone);
  }, [hydrated, onEditSectionTitle, pending, ready, sections, setAside]);

  return sections.flatMap((section) =>
    section.lessons
      .filter((lesson) => !lesson.isPendingCreation)
      .map((lesson) => (
        <KeptLessonCard
          key={lesson.id}
          lesson={lesson}
          number={
            sections
              .flatMap((item) => item.lessons)
              .findIndex((item) => item.id === lesson.id) + 1
          }
          hydrated={hydrated}
          onChange={(patch) => onLessonChange(section.id, lesson.id, patch)}
        />
      )),
  );
}
