import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import type { FormEvent, ReactNode } from "react";
import { useState, useEffect } from "react";
import { useQueries } from "@tanstack/react-query";

import {
  escapeCloses,
  SidePanelHeader,
  useSidePanel,
} from "../../components/SidePanel";
import { DropdownMenuItem } from "../../components/ui/dropdown-menu";
import { useCourseEditor, useMyCourses } from "../../services/courses";
import {
  quizKeys,
  quizzesService,
  useCourseQuizAssignments,
} from "../../services/quizzes";
import { useAuthStore } from "../../store/auth.store";
import { TaskMenu } from "../../tasks/TaskMenu";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskSendClasses,
} from "../../tasks/taskPageStyles";
import { quizzesStartedFor } from "../quizBuilderDraft";
import { CourseCover } from "./quizLook";

export interface NewQuizDraft {
  courseId: string;
  lessonId: string;
  title: string;
  /** The title was typed: choosing a lesson no longer replaces it. */
  typed: boolean;
}

export const EMPTY_DRAFT: NewQuizDraft = {
  courseId: "",
  lessonId: "",
  title: "",
  typed: false,
};

/** What the tab kept is checked before the form takes it. */
export const isNewQuizDraft = (value: unknown): value is NewQuizDraft => {
  const draft = value as Partial<NewQuizDraft> | null;
  return (
    typeof draft?.courseId === "string" &&
    typeof draft.lessonId === "string" &&
    typeof draft.title === "string" &&
    typeof draft.typed === "boolean"
  );
};

type Missing = "course" | "lesson" | "title";

/** In a menu with no choice in it: why, and what to do about it. */
function MenuNote({
  children,
  action,
  onAction,
}: {
  children: ReactNode;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <>
      <p role="status" className="m-0 px-2.5 py-2 text-sm text-(--muted)">
        {children}
      </p>
      {action ? (
        <DropdownMenuItem
          closeOnClick={false}
          className="min-h-10 font-semibold"
          onClick={onAction}
        >
          {action}
        </DropdownMenuItem>
      ) : null}
    </>
  );
}

/**
 * Course, lesson and title. The quiz itself is made in the lesson's own
 * editor, which this opens with the title filled in.
 */
export function CreateQuizPanel({
  draft,
  onDraft,
  onCancel,
  onCreate,
  onCreateCourse,
}: {
  draft: NewQuizDraft;
  onDraft: (draft: NewQuizDraft) => void;
  onCancel: () => void;
  onCreate: (draft: NewQuizDraft) => void;
  /** Left out for someone who may not make a course. */
  onCreateCourse?: () => void;
}) {
  const { close } = useSidePanel();
  const courses = useMyCourses();
  const editor = useCourseEditor(draft.courseId || null);
  const assignments = useCourseQuizAssignments(draft.courseId || null);
  const [missing, setMissing] = useState<Missing | null>(null);

  const course = courses.data?.courses.find(
    (item) => item.id === draft.courseId,
  );
  const loaded = Boolean(editor.data && assignments.data);
  const taken = new Set(assignments.data?.map((item) => item.lessonId));
  const free = loaded
    ? editor
        .data!.sections.flatMap((section) => section.lessons ?? [])
        .filter((lesson) => !taken.has(lesson.id))
    : [];
  const lesson = free.find((item) => item.id === draft.lessonId);
  // A quiz begun on this lesson and never put on it is the one the editor
  // reopens, by the same rule (LessonQuizPart): still there, never published.
  // shortcut: with several, the editor may prefer one with unsaved work.
  const accountId = useAuthStore((state) => state.user?.id);
  const started = useQueries({
    queries: (accountId && lesson
      ? quizzesStartedFor(accountId, lesson.id)
      : []
    ).map((id) => ({
      queryKey: quizKeys.detail(id),
      queryFn: () => quizzesService.get(id),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const looking = started.some((query) => query.isPending);
  const earlier = started.find((query) =>
    query.data?.versions.every((version) => !version.publishedAt),
  )?.data;
  // Lessons that are already there stay in use when asking again fails.
  const failed = Boolean(
    draft.courseId &&
    free.length === 0 &&
    (editor.isError || assignments.isError),
  );

  // A kept course that is gone by now is let go; the typed title stays.
  const gone = Boolean(
    draft.courseId && courses.data && !courses.isFetching && !course,
  );
  useEffect(() => {
    if (gone) onDraft({ ...draft, courseId: "", lessonId: "" });
  }, [gone, draft, onDraft]);

  // Nothing to choose a lesson from: the button cannot be pressed.
  const noLesson = !failed && (!loaded || free.length === 0);

  // The keyboard starts on the first choice.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      document.getElementById("new-quiz-course")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (looking) return;
    const gap: Missing | null = !course
      ? "course"
      : !lesson
        ? "lesson"
        : !earlier && !draft.title.trim()
          ? "title"
          : null;
    setMissing(gap);
    // A greyed-out button takes no keyboard: the course is what to change.
    if (gap)
      document
        .getElementById(
          `new-quiz-${gap === "lesson" && noLesson ? "course" : gap}`,
        )
        ?.focus();
    // The earlier quiz keeps its own name.
    if (!gap) onCreate({ ...draft, title: earlier ? "" : draft.title.trim() });
  };

  const field = (
    name: Missing,
    label: string,
    error: string,
    control: ReactNode,
  ) => (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label className={taskLabelClasses} htmlFor={`new-quiz-${name}`}>
          {label}
        </label>
        <span role="alert" className="text-xs font-semibold text-rose-500">
          {missing === name ? error : ""}
        </span>
      </div>
      {control}
    </div>
  );
  const picker = `${taskFieldClasses} flex cursor-pointer items-center gap-2.5 text-left disabled:cursor-not-allowed disabled:opacity-55`;

  return (
    <>
      <SidePanelHeader
        title={<b className="text-sm font-bold text-(--text)">Create quiz</b>}
      />
      <form
        {...escapeCloses}
        noValidate
        autoComplete="off"
        onSubmit={submit}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto overscroll-contain px-4.5 py-4.5 max-[780px]:px-3.5">
          {field(
            "course",
            "Course",
            "Choose a course first",
            <TaskMenu
              heading="Course"
              value={draft.courseId || null}
              searchable
              searchLabel="Find a course"
              notFound="No course with that name."
              empty={
                courses.isPending ? (
                  <MenuNote>Loading courses…</MenuNote>
                ) : courses.isError ? (
                  <MenuNote
                    action="Try again"
                    onAction={() => void courses.refetch()}
                  >
                    The courses could not be loaded.
                  </MenuNote>
                ) : (
                  <MenuNote
                    action={onCreateCourse && "Create a course"}
                    onAction={onCreateCourse}
                  >
                    You have no course yet.
                  </MenuNote>
                )
              }
              options={(courses.data?.courses ?? []).map((item) => ({
                value: item.id,
                label: item.title,
                icon: <CourseCover url={item.thumbnailUrl} className="w-11" />,
              }))}
              onPick={(courseId) => {
                setMissing(null);
                onDraft({
                  ...draft,
                  courseId,
                  lessonId: "",
                  title: draft.typed ? draft.title : "",
                });
              }}
              trigger={
                <button id="new-quiz-course" type="button" className={picker}>
                  {course ? (
                    <CourseCover url={course.thumbnailUrl} className="w-11" />
                  ) : (
                    <BookOpen size={17} aria-hidden="true" />
                  )}
                  <span
                    className={`min-w-0 flex-1 truncate ${course ? "" : "text-(--muted)"}`}
                  >
                    {course?.title ?? "Choose a course"}
                  </span>
                  <CaretDown size={14} aria-hidden="true" />
                </button>
              }
            />,
          )}
          {field(
            "lesson",
            "Lesson",
            "Choose a lesson first",
            <TaskMenu
              heading="Lessons that have no quiz yet"
              empty={
                failed ? (
                  <MenuNote
                    action="Try again"
                    onAction={() => {
                      if (editor.isError) void editor.refetch();
                      if (assignments.isError) void assignments.refetch();
                    }}
                  >
                    The lessons could not be loaded.
                  </MenuNote>
                ) : (
                  <MenuNote>
                    {loaded ? "Every lesson has a quiz." : "Loading lessons…"}
                  </MenuNote>
                )
              }
              value={draft.lessonId || null}
              options={free.map((item) => ({
                value: item.id,
                label: item.title,
              }))}
              onPick={(lessonId) => {
                setMissing(null);
                onDraft({
                  ...draft,
                  lessonId,
                  title: draft.typed
                    ? draft.title
                    : (free.find((item) => item.id === lessonId)?.title ?? ""),
                });
              }}
              trigger={
                <button
                  id="new-quiz-lesson"
                  type="button"
                  disabled={noLesson}
                  className={picker}
                >
                  <ListBullets size={17} aria-hidden="true" />
                  <span
                    className={`min-w-0 flex-1 truncate ${lesson ? "" : "text-(--muted)"}`}
                  >
                    {lesson?.title ??
                      (!draft.courseId
                        ? "Choose the course first"
                        : failed
                          ? "The lessons could not be loaded"
                          : !loaded
                            ? "Loading lessons…"
                            : free.length === 0
                              ? "Every lesson has a quiz"
                              : "Choose a lesson")}
                  </span>
                  <CaretDown size={14} aria-hidden="true" />
                </button>
              }
            />,
          )}
          {earlier ? (
            <p
              role="status"
              className="m-0 text-[0.8125rem]/5 text-pretty wrap-anywhere text-(--text-secondary)"
            >
              This lesson already has an unfinished quiz, so no new title is
              needed. The editor opens on your unfinished work.
            </p>
          ) : (
            field(
              "title",
              "Title",
              "Write a title first",
              <input
                id="new-quiz-title"
                value={draft.title}
                maxLength={255}
                placeholder="What is it about?"
                onChange={(event) => {
                  setMissing(null);
                  onDraft({
                    ...draft,
                    title: event.target.value,
                    typed: Boolean(event.target.value.trim()),
                  });
                }}
                className={taskFieldClasses}
              />,
            )
          )}
          <p className="m-0 text-[0.8125rem]/5 text-(--muted)">
            Nothing is saved until you write something. Then it is a draft, and
            learners see it when you publish it.
          </p>
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4.5 py-3">
          <button
            type="button"
            onClick={() => {
              onCancel();
              close();
            }}
            className={taskQuietClasses}
          >
            Cancel
          </button>
          <button type="submit" className={taskSendClasses}>
            Write the questions
          </button>
        </div>
      </form>
    </>
  );
}
