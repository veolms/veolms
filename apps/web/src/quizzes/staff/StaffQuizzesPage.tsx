import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import { GaugeIcon as Gauge } from "@phosphor-icons/react/Gauge";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { useQueryClient } from "@tanstack/react-query";
import type {
  RestoreQuizRequest,
  StaffQuizRow as Quiz,
} from "@veolms/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import { fullId, shortId } from "../../components/addressIds";
import { Button } from "../../components/Button";
import { ElevatedCard } from "../../components/ElevatedCard";
import { LoadError } from "../../components/LoadError";
import { PageHeading } from "../../components/PageHeading";
import { SidePanel } from "../../components/SidePanel";
import { StatBoxes, type StatBox } from "../../components/StatBoxes";
import { UndoNotice } from "../../components/UndoNotice";
import { useSidePanelVariant } from "../../components/useSidePanelVariant";
import { useCompactList } from "../../coupons/useCompactList";
import { getApiError } from "../../lib/api-error";
import { useItemNavigate } from "../../navigation/useItemNavigate";
import { useCapabilities } from "../../services/authorization/authorization.queries";
import {
  quizKeys,
  quizzesService,
  useDeleteQuiz,
  useRestoreQuiz,
  useSetQuizStatus,
  useStaffQuiz,
  useStaffQuizzes,
} from "../../services/quizzes";
import { useStudents } from "../../services/students";
import { useExtensionPageSidebarPreferences } from "../../shell/extensionPageOutlet";
import { getNavigationIconColor } from "../../shell/navigation";
import { useStableOrder } from "../../tasks/useStableOrder";
import {
  CreateQuizPanel,
  EMPTY_DRAFT,
  type NewQuizDraft,
} from "./CreateQuizPanel";
import { percent, type QuizCourse } from "./quizLook";
import { QuizSidePanel, type QuizPanelPlace } from "./QuizSidePanel";
import { StaffQuizFiltersBar } from "./StaffQuizFiltersBar";
import { quizColumns, StaffQuizRow } from "./StaffQuizRow";
import { useStaffQuizFilters } from "./useStaffQuizFilters";

const NOTICE_MS = 8_000;
/**
 * Whether the address has a quiz (or the new one) open. Just after Back the
 * page still shows the panel that is leaving; going by that, the next step
 * would replace the list in the history, and Back from it would leave the app.
 */
const panelInAddress = () => window.location.pathname !== "/quizzes";

/** What in the address belongs to the open quiz, and leaves with it. */
const OWN = ["tab", "lesson", "student"] as const;

export interface StaffQuizzesPageProps {
  /** The quiz open in the panel; none when closed. */
  openQuiz: string | null;
  /** At /quizzes/create: the panel holds the new quiz form. */
  creating: boolean;
  onNavigatePage?: (destination: string) => void;
  /** To the lesson's quiz editor, with the title already there. */
  onWriteQuiz: (courseId: string, lessonId: string, title: string) => void;
}

/** /quizzes(/:quizId): every quiz the viewer works on, and the open one beside it. */
export function StaffQuizzesPage({
  openQuiz,
  creating,
  onNavigatePage,
  onWriteQuiz,
}: StaffQuizzesPageProps) {
  const { can } = useCapabilities();
  const navigateItem = useItemNavigate();
  const queryClient = useQueryClient();
  const sidebarPreferences = useExtensionPageSidebarPreferences();
  const filter = useStaffQuizFilters({
    path: openQuiz ? `/quizzes/${openQuiz}` : "/quizzes",
    list: "/quizzes",
  });
  const { address, setAddress } = filter;

  const list = useStaffQuizzes(filter.params);
  const pages = list.data?.pages;
  const latest = pages?.at(-1);
  const rows = useStableOrder(
    pages?.flatMap((page) => page.quizzes) ?? [],
    JSON.stringify(filter.params),
  );
  const courses = new Map<string, QuizCourse>(
    latest?.courses.map((course) => [course.id, course]),
  );
  const total = latest?.total;
  const canSeeResults = latest?.canSeeResults ?? false;
  const open = useStaffQuiz(openQuiz);

  // The editor in the panel saves in several ways, and each one puts the saved
  // quiz in its cache entry: the list and the open quiz are then read again.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        const [first, second] = event.query.queryKey;
        if (
          event.type === "updated" &&
          event.action.type === "success" &&
          first === quizKeys.all[0] &&
          second === quizKeys.details()[1]
        )
          void queryClient.invalidateQueries({ queryKey: quizKeys.staff() });
      }),
    [queryClient],
  );
  const openRow = open.data?.quizzes[0];

  // An address can ask for the order by results from someone without them.
  const refused =
    filter.sort === "pass" &&
    list.isError &&
    getApiError(list.error).status === 403;
  const { setSort } = filter;
  useEffect(() => {
    if (refused) setSort("recent");
  }, [refused, setSort]);

  // The open quiz is in the path; what of it shows, in the query.
  const showQuiz = useCallback(
    (id: string | null, also: Record<string, string> = {}) => {
      const query = new URLSearchParams(window.location.search);
      query.delete("lesson");
      query.delete("student");
      // Stepping on keeps the section; a freshly opened quiz starts at Details.
      if (!openQuiz || !id || query.get("tab") === "edit") query.delete("tab");
      for (const [name, value] of Object.entries(also)) query.set(name, value);
      const search = query.size ? `?${query}` : "";
      navigateItem(`/quizzes${id ? `/${id}` : ""}${search}`, {
        open: panelInAddress(),
        closes: id === null,
        own: OWN,
      });
    },
    [openQuiz, navigateItem],
  );
  const openIndex = rows.findIndex((quiz) => quiz.id === openQuiz);
  const stepTo = (index: number) => {
    const next = rows[index];
    if (next) showQuiz(next.id);
  };

  const place: QuizPanelPlace = {
    tab: address.tab,
    lesson: address.lesson ? fullId(address.lesson) : undefined,
    student: address.student ? fullId(address.student) : undefined,
  };
  const onPlace = (changes: Partial<QuizPanelPlace>) => {
    // The editor's changes show in the list once it is left.
    if (address.tab === "edit")
      void queryClient.invalidateQueries({ queryKey: quizKeys.staff() });
    setAddress({
      ...("tab" in changes ? { tab: changes.tab ?? "", student: "" } : {}),
      ...("lesson" in changes
        ? { lesson: shortId(changes.lesson!), student: "" }
        : {}),
      ...("student" in changes
        ? { student: changes.student ? shortId(changes.student) : "" }
        : {}),
    });
  };

  const [notice, setNotice] = useState<{ text: string; undo?: () => void }>();
  const noticeTimer = useRef(0);
  const say = useCallback((text: string, undo?: () => void) => {
    window.clearTimeout(noticeTimer.current);
    setNotice({
      text,
      undo: undo
        ? () => {
            setNotice(undefined);
            undo();
          }
        : undefined,
    });
    noticeTimer.current = window.setTimeout(
      () => setNotice(undefined),
      NOTICE_MS,
    );
  }, []);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const sayError = (error: unknown) => say(getApiError(error).message);

  const setStatus = useSetQuizStatus();
  const changeStatus = (quiz: Quiz, status: "draft" | "published") => {
    if (status === "published" && quiz.questionCount === 0)
      return say("Add a question first");
    const before = quiz.status === "published" ? "published" : "draft";
    setStatus.mutate(
      { id: quiz.id, status },
      {
        onSuccess: () =>
          say(
            status === "published"
              ? "Published. Learners can take it now."
              : "Now a draft. Learners do not see it.",
            () =>
              setStatus.mutate(
                { id: quiz.id, status: before },
                { onError: sayError },
              ),
          ),
        onError: sayError,
      },
    );
  };

  const deleteQuiz = useDeleteQuiz();
  const restoreQuiz = useRestoreQuiz();
  const remove = async (quiz: Quiz) => {
    try {
      // Read first: Undo puts it back on its lessons exactly as it was.
      const assignments: RestoreQuizRequest["assignments"] = [];
      for (const courseId of new Set(
        quiz.lessons.map((lesson) => lesson.courseId),
      ))
        for (const item of await quizzesService.listCourseAssignments(courseId))
          if (item.quizId === quiz.id)
            assignments.push({
              lessonId: item.lessonId,
              quizVersionId: item.quizVersionId,
              required: item.required,
              passPercentage: item.passPercentage,
              maxAttempts: item.maxAttempts,
              timeLimitSeconds: item.timeLimitSeconds,
              shuffleQuestions: item.shuffleQuestions,
              shuffleOptions: item.shuffleOptions,
              feedbackMode: item.feedbackMode,
              availableFrom: item.availableFrom
                ? new Date(item.availableFrom)
                : null,
              availableUntil: item.availableUntil
                ? new Date(item.availableUntil)
                : null,
            });
      await deleteQuiz.mutateAsync(quiz.id);
      showQuiz(null);
      say("Quiz deleted.", () =>
        restoreQuiz.mutate(
          { id: quiz.id, payload: { assignments } },
          { onError: sayError },
        ),
      );
    } catch (error) {
      sayError(error);
    }
  };

  const [draft, setDraft] = useState<NewQuizDraft>(EMPTY_DRAFT);
  const startCreate = () => {
    const [only, ...more] = filter.course.selected;
    if (
      !draft.courseId &&
      only &&
      !more.length &&
      filter.course.mode === "include"
    )
      setDraft({ ...draft, courseId: only });
    navigateItem(`/quizzes/create${window.location.search}`, {
      open: panelInAddress(),
      closes: false,
      own: OWN,
    });
  };

  // How many learners there are, of all courses, is the Students list's count.
  const coursesPicked = filter.course.selected.length > 0;
  const students = useStudents(
    { limit: 1 },
    { enabled: can("student.read") && !coursesPicked },
  );
  const learners = coursesPicked
    ? latest?.summary.learners
    : can("student.read")
      ? students.data?.pages[0]?.totalCount
      : null;
  const mean = (value: number | null | undefined) =>
    value === undefined
      ? undefined
      : value === null
        ? "None yet"
        : percent(value);
  const stats: StatBox[] = [
    {
      label: "Total quizzes",
      value: latest?.summary.totalQuizzes,
      icon: Exam,
      color: "#fb923c",
    },
  ];
  // A number the viewer may not see has no box: never a zero in its place.
  if (learners !== null)
    stats.push({
      label: "Enrolled learners",
      value: learners,
      icon: Users,
      color: "#2dd4bf",
    });
  if (!latest || canSeeResults)
    stats.push(
      {
        label: "Average score",
        value: mean(latest?.summary.averageScore),
        icon: Gauge,
        color: "#60a5fa",
      },
      {
        label: "Pass rate",
        value: mean(latest?.summary.passRate),
        icon: CheckCircle,
        color: "#4ade80",
      },
    );

  const { ref, filterBarRef, compact } = useCompactList();
  const variant = useSidePanelVariant();
  // A sheet or slide-over shuts the page off, to a screen reader too: the
  // message, and its Undo, then go inside it.
  const covered = variant !== "desktop" && Boolean(openQuiz);
  const message = notice ? <UndoNotice {...notice} /> : null;
  const showResults = canSeeResults;
  const left = (total ?? 0) - rows.length;

  return (
    <main
      ref={ref}
      data-quiz-surface=""
      className="@container mx-auto flex w-full max-w-[1800px] min-w-0 flex-col"
      aria-labelledby="quizzes-title"
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <PageHeading
          id="quizzes-title"
          copyClassName="min-w-0 flex-1 @max-[27rem]:[&>p]:hidden"
          title="Quizzes"
          icon={
            <Exam
              size={28}
              weight="fill"
              aria-hidden="true"
              style={{
                color: getNavigationIconColor("Quizzes", sidebarPreferences),
              }}
              className="shrink-0"
            />
          }
          description="Every quiz, and how learners do in it."
        />
        {can("quiz.create") ? (
          <Button
            motion="static"
            elevation="flat"
            className="rounded-xl! text-sm! font-semibold!"
            onClick={startCreate}
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            Create quiz
          </Button>
        ) : null}
      </div>

      <StatBoxes stats={stats} />

      <StaffQuizFiltersBar
        ref={filterBarRef}
        compact={compact}
        total={total}
        filter={filter}
        courses={latest?.courses ?? []}
        canSeeResults={canSeeResults}
      />

      {list.isPending ? (
        <ListSkeleton />
      ) : list.isError && !list.data ? (
        <LoadError
          subject="your quizzes"
          message="They are safe. Check your connection and try again."
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <ElevatedCard
          padded
          className="flex flex-col items-center gap-2 py-12 text-center"
        >
          <Tray
            size={36}
            weight="duotone"
            className="text-(--accent-ink,var(--accent))"
            aria-hidden="true"
          />
          <p className="m-0 font-semibold text-(--text)">No quizzes here</p>
          <p className="m-0 text-sm text-(--muted)">
            {filter.narrowed
              ? "Nothing matches these filters."
              : "Create your first quiz to build your assessment library."}
          </p>
          {filter.narrowed ? (
            <button
              type="button"
              onClick={filter.clear}
              className="min-h-10 cursor-pointer border-0 bg-transparent text-sm! font-semibold! text-(--accent-ink,var(--accent)) hover:underline"
            >
              Clear filters
            </button>
          ) : null}
        </ElevatedCard>
      ) : (
        <ElevatedCard as="div" className="@container/quiz-list overflow-clip">
          {compact ? null : (
            <div
              aria-hidden="true"
              className={`h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[0.6875rem] font-bold tracking-[0.06em] whitespace-nowrap text-(--muted) uppercase ${quizColumns(showResults)}`}
            >
              <span className="col-span-2">Quiz</span>
              <span>Status</span>
              {showResults ? (
                <>
                  <span>Average</span>
                  <span>Pass rate</span>
                </>
              ) : null}
              <span />
            </div>
          )}
          <ul aria-label="Quizzes list" className="m-0 list-none p-0">
            {rows.map((quiz) => (
              <StaffQuizRow
                key={quiz.id}
                quiz={quiz}
                courses={courses}
                open={quiz.id === openQuiz}
                compact={compact}
                showResults={showResults}
                canChange={can("quiz.publish")}
                onStatus={(status) => changeStatus(quiz, status)}
                onOpen={() => showQuiz(quiz.id === openQuiz ? null : quiz.id)}
              />
            ))}
          </ul>
          {list.hasNextPage && left > 0 ? (
            <button
              type="button"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
              className="h-13 w-full cursor-pointer rounded-none border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-transparent text-sm! font-semibold! text-(--text-secondary) hover:bg-(--hover) disabled:opacity-60"
            >
              {list.isFetchingNextPage
                ? "Loading…"
                : list.isFetchNextPageError
                  ? "Could not load more. Try again"
                  : `Show ${Math.min(left, 30)} more`}
            </button>
          ) : null}
        </ElevatedCard>
      )}

      {covered ? null : message}

      {creating && can("quiz.create") ? (
        <SidePanel
          itemId="new"
          noun="quiz"
          storageKey="veolms-quizzes-panel-width"
          onClose={() => showQuiz(null)}
          onReopen={startCreate}
          wideList
        >
          <CreateQuizPanel
            draft={draft}
            onDraft={setDraft}
            onCancel={() => setDraft(EMPTY_DRAFT)}
            onCreate={({ courseId, lessonId, title }) => {
              setDraft(EMPTY_DRAFT);
              onWriteQuiz(courseId, lessonId, title);
            }}
          />
        </SidePanel>
      ) : (
        <QuizSidePanel
          quizId={openQuiz}
          data={open.data}
          error={open.isError}
          onRetry={() => void open.refetch()}
          place={place}
          onPlace={onPlace}
          onClose={() => showQuiz(null)}
          onReopen={showQuiz}
          onOpenStudent={(quizId, assignmentId) =>
            showQuiz(quizId, {
              tab: "students",
              lesson: shortId(assignmentId),
              ...(address.student ? { student: address.student } : {}),
            })
          }
          step={{
            hasPrev: openIndex > 0,
            hasNext: openIndex >= 0 && openIndex < rows.length - 1,
            onPrev: () => stepTo(openIndex - 1),
            onNext: () => stepTo(openIndex + 1),
          }}
          position={{ index: openIndex, total: total ?? 0 }}
          can={{
            update: can("quiz.settings.update"),
            publish: can("quiz.publish"),
            delete: can("quiz.delete"),
          }}
          onStatus={(status) => openRow && changeStatus(openRow, status)}
          onDelete={() => openRow && void remove(openRow)}
          onLearnerView={(courseId, lessonId) =>
            onNavigatePage?.(
              `/learn/${encodeURIComponent(courseId)}?lessonId=${encodeURIComponent(lessonId)}&view=quiz`,
            )
          }
          notice={covered ? message : null}
        />
      )}
    </main>
  );
}

function ListSkeleton() {
  return (
    <ElevatedCard as="div" className="overflow-clip" aria-hidden="true">
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex h-19 items-center gap-3.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5.5 first:border-t-0"
        >
          <span className="h-11.25 w-20 rounded-[7px] bg-(--surface-strong)" />
          <span className="flex-1">
            <span className="block h-3.5 w-1/2 rounded bg-(--surface-strong)" />
            <span className="mt-2 block h-3 w-1/3 rounded bg-(--surface-strong)" />
          </span>
        </div>
      ))}
    </ElevatedCard>
  );
}
