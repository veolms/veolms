import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import { GaugeIcon as Gauge } from "@phosphor-icons/react/Gauge";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { useQueryClient } from "@tanstack/react-query";
import type { StaffQuizRow as Quiz } from "@veolms/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import { fullId, shortId } from "../../components/addressIds";
import {
  ADDRESS_KEYS,
  readSelection,
} from "../../components/useAddressFilters";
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
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import {
  isItemStillOpen,
  useItemNavigate,
} from "../../navigation/useItemNavigate";
import { useKeptWriting } from "../../learning/keptWriting";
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
  isNewQuizDraft,
} from "./CreateQuizPanel";
import { percent, type QuizCourse } from "./quizLook";
import { QuizSidePanel, type QuizPanelPlace } from "./QuizSidePanel";
import { StaffQuizFiltersBar } from "./StaffQuizFiltersBar";
import { quizColumns, StaffQuizRow } from "./StaffQuizRow";
import { STATUS_CHOICES, useStaffQuizFilters } from "./useStaffQuizFilters";

/** What in the address belongs to the open quiz, and leaves with it. */
const OWN = ["tab", "lesson", "student", "find", "result", "xresult"] as const;

const NOTICE_MS = 8_000;

/**
 * Puts the keyboard on a quiz's row once it is listed (and `gone`'s row is
 * not); with no quiz named, or one that is not there once the list is no longer
 * `loading`, on the search. Only while the keyboard is nowhere
 * (on the page or what holds the target): it is never taken from a control. It
 * keeps watching for ten seconds, as a closing panel or a redrawn list can drop
 * the keyboard late, and stops at the person's first press.
 */
function focusRow(id?: string, gone?: string, loading?: () => boolean) {
  const row = (quizId: string) =>
    document.querySelector<HTMLElement>(
      `[data-quiz="${CSS.escape(quizId)}"] button`,
    );
  const presses = ["keydown", "pointerdown", "wheel"] as const;
  let tries = 0;
  const stop = () => {
    window.clearInterval(timer);
    for (const press of presses) window.removeEventListener(press, stop, true);
  };
  const timer = window.setInterval(() => {
    const listed = id ? row(id) : null;
    const target =
      listed || (id && loading?.() !== false)
        ? listed
        : document.querySelector<HTMLElement>('[aria-label="Search quizzes"]');
    if (
      target &&
      !(gone && row(gone)) &&
      document.activeElement?.contains(target)
    )
      target.focus({ preventScroll: true });
    if (++tries === 100) stop();
  }, 100);
  for (const press of presses) window.addEventListener(press, stop, true);
}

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
    list.isPlaceholderData || list.isFetching,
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
  // A link with a broken id is refused (400): no retry can mend it.
  const badLink = open.isError && getApiError(open.error).status === 400;

  // An address can ask for the order by results from someone without them.
  const refused =
    (filter.sort === "pass" || filter.sort === "tried") &&
    list.isError &&
    getApiError(list.error).status === 403;
  const { setSort } = filter;
  useEffect(() => {
    if (refused) setSort("recent");
  }, [refused, setSort]);

  // Another one over the open quiz goes beneath the steps for Back of its
  // student and, where it covers the page, of the panel. Left there, they
  // would keep the old quiz as one more stop.
  const inPlace = useCallback(
    (go: () => void) => {
      if (openQuiz) beneathBackEntry(() => beneathBackEntry(go));
      else go();
    },
    [openQuiz],
  );
  // The open quiz is in the path; what of it shows, in the query.
  const showQuiz = useCallback(
    (id: string | null, also: Record<string, string> = {}) => {
      const go = () => {
        const query = new URLSearchParams(window.location.search);
        query.delete("lesson");
        for (const name of ["student", "find", "result", "xresult"])
          query.delete(name);
        // Stepping on keeps the section; a freshly opened quiz starts at Details.
        if (!openQuiz || !id || query.get("tab") === "edit")
          query.delete("tab");
        for (const [name, value] of Object.entries(also))
          query.set(name, value);
        const search = query.size ? `?${query}` : "";
        navigateItem(`/quizzes${id ? `/${id}` : ""}${search}`, {
          open: Boolean(openQuiz) || creating,
          closes: id === null,
          own: OWN,
        });
      };
      // Closing sees to those steps itself.
      if (id) inPlace(go);
      else go();
    },
    [openQuiz, creating, navigateItem, inPlace],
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
    find: address.find,
    result: address.result,
    exceptResult: address.xresult,
  };
  const onPlace = (changes: Partial<QuizPanelPlace>) => {
    // The editor's changes show in the list once it is left.
    if (address.tab === "edit")
      void queryClient.invalidateQueries({ queryKey: quizKeys.staff() });
    setAddress({
      ...("tab" in changes ? { tab: changes.tab ?? "", student: "" } : {}),
      ...("lesson" in changes
        ? {
            lesson: shortId(changes.lesson!),
            student: "",
            find: "",
            result: "",
            xresult: "",
          }
        : {}),
      ...("find" in changes ? { find: changes.find } : {}),
      ...("result" in changes
        ? { result: changes.result, xresult: changes.exceptResult }
        : {}),
      ...("student" in changes
        ? { student: changes.student ? shortId(changes.student) : "" }
        : {}),
    });
  };

  const [notice, setNotice] = useState<{ text: string; undo?: () => void }>();
  const noticeTimer = useRef(0);
  // Presses and messages, counted in order. A late answer must not take the
  // place of an Undo put up since its press: it waits for that one to leave.
  const clock = useRef(0);
  const press = () => ++clock.current;
  const undoUp = useRef(0);
  const waiting = useRef<(() => void)[]>([]);
  const next = useCallback(() => {
    undoUp.current = 0;
    setNotice(undefined);
    waiting.current.shift()?.();
  }, []);
  const say = useCallback(
    (text: string, undo?: () => void, pressed = Infinity) => {
      const show = () => {
        if (undoUp.current > pressed) return void waiting.current.push(show);
        window.clearTimeout(noticeTimer.current);
        undoUp.current = undo ? ++clock.current : 0;
        setNotice({
          text,
          undo: undo
            ? () => {
                // First the press, so that what waited counts as newer.
                undo();
                next();
              }
            : undefined,
        });
        noticeTimer.current = window.setTimeout(next, NOTICE_MS);
      };
      show();
    },
    [next],
  );
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const sayError = (error: unknown, pressed?: number) =>
    say(getApiError(error).message, undefined, pressed);

  const setStatus = useSetQuizStatus();
  // Quizzes with a change on its way: a second press is not sent again, and a
  // delete waits for the change.
  const sending = useRef(new Map<string, Promise<unknown>>());
  const deleting = useRef(new Set<string>());
  const sendStatus = (
    id: string,
    status: "draft" | "published",
    done?: (pressed: number) => void,
  ) => {
    if (sending.current.has(id) || deleting.current.has(id)) return;
    const pressed = press();
    // The promise, not mutate's callbacks: those are dropped for all but the
    // latest call, and this quiz must always be freed again.
    const change = setStatus
      .mutateAsync({ id, status })
      .then(
        () => done?.(pressed),
        (error) => sayError(error, pressed),
      )
      .finally(() => sending.current.delete(id));
    sending.current.set(id, change);
  };
  const changeStatus = (quiz: Quiz, status: "draft" | "published") => {
    if (status === "published" && quiz.questionCount === 0)
      return say("Add a question first");
    const before = quiz.status === "published" ? "published" : "draft";
    sendStatus(quiz.id, status, (pressed) => {
      // Its delete is waiting on this change, and says the rest.
      if (deleting.current.has(quiz.id)) return;
      // The filter and, below, what is open are read from the address: an
      // answer can come before the page has drawn what was pressed last.
      const query = new URLSearchParams(window.location.search);
      const { selected, mode } = readSelection(
        query.get(ADDRESS_KEYS.status) ?? "",
        query.get(ADDRESS_KEYS.exceptStatus) ?? "",
        STATUS_CHOICES,
      );
      // The Status filter no longer shows it.
      const gone =
        selected.length > 0 &&
        selected.includes(status) === (mode === "exclude");
      const done =
        status === "published"
          ? quiz.lessons.some((lesson) => lesson.live)
            ? "Published. Learners can take it now."
            : quiz.lessons.length
              ? "Published."
              : quiz.inNote
                ? "Published. Learners can take it in a note."
                : "Published. It is on no lesson, so no learner can take it yet."
          : "Now a draft. Learners do not see it.";
      say(
        gone ? `${done} It left this list.` : done,
        () => sendStatus(quiz.id, before),
        pressed,
      );
    });
  };

  const deleteQuiz = useDeleteQuiz();
  const restoreQuiz = useRestoreQuiz();
  // The server leaves out a lesson that has another quiz by now.
  const sayWhatCameBack = async (quiz: Quiz, pressed: number) => {
    try {
      const after = await quizzesService.listStaff({ quizId: quiz.id });
      if ((after.quizzes[0]?.lessons.length ?? 0) < quiz.lessons.length)
        say(
          "The quiz is back, but not on its old lesson. That lesson may have another quiz now.",
          undefined,
          pressed,
        );
    } catch {
      // It is back; the list shows where it stands.
    }
  };
  const remove = async (quiz: Quiz) => {
    if (deleting.current.has(quiz.id)) return;
    deleting.current.add(quiz.id);
    const pressed = press();
    try {
      // The next row, or the first one: the keyboard goes there.
      const at = rows.findIndex((row) => row.id === quiz.id);
      const following = rows[at + 1] ?? rows.find((row) => row.id !== quiz.id);
      await sending.current.get(quiz.id);
      await deleteQuiz.mutateAsync(quiz.id);
      // A quiz or the new quiz form opened in between stays, with the keyboard.
      // "create" for the form, nothing for the list alone.
      const now = window.location.pathname.split("/")[2];
      if (now === quiz.id) showQuiz(null);
      if (!now || now === quiz.id) {
        // With no other row, the search.
        focusRow(following?.id, quiz.id);
      }
      // The server puts it back on its lessons by the delete's own mark.
      // A refused restore keeps Undo beside the reason.
      const undo = () => {
        const undone = press();
        // The promise, as for a status: a second Undo must not drop this answer.
        void restoreQuiz
          .mutateAsync({ id: quiz.id, payload: { assignments: [] } })
          .then(
            () => {
              focusRow(quiz.id);
              void sayWhatCameBack(quiz, undone);
            },
            (error) => say(getApiError(error).message, undo, undone),
          );
      };
      say("Quiz deleted.", undo, pressed);
    } catch (error) {
      sayError(error, pressed);
    } finally {
      deleting.current.delete(quiz.id);
    }
  };

  // Kept in the tab, per account: a reload or another section loses nothing.
  const [kept, setDraft] = useKeptWriting("quiz-new", isNewQuizDraft);
  const draft = kept ?? EMPTY_DRAFT;
  const startCreate = () => {
    const [only, ...more] = filter.course.selected;
    if (
      !draft.courseId &&
      only &&
      !more.length &&
      filter.course.mode === "include"
    )
      setDraft({ ...draft, courseId: only });
    inPlace(() =>
      navigateItem(`/quizzes/create${window.location.search}`, {
        open: Boolean(openQuiz) || creating,
        closes: false,
        own: OWN,
      }),
    );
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
                onOpen={() =>
                  showQuiz(
                    quiz.id === openQuiz && isItemStillOpen("/quizzes")
                      ? null
                      : quiz.id,
                  )
                }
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
          onTablet="narrow"
        >
          <CreateQuizPanel
            draft={draft}
            onDraft={setDraft}
            onCancel={() => setDraft(null)}
            onCreate={({ courseId, lessonId, title }) => {
              setDraft(null);
              onWriteQuiz(courseId, lessonId, title);
            }}
            onCreateCourse={
              can("course.create")
                ? () => onNavigatePage?.("/courses/create")
                : undefined
            }
          />
        </SidePanel>
      ) : (
        <QuizSidePanel
          quizId={openQuiz}
          data={open.data}
          error={open.isError && !badLink}
          missing={badLink}
          onRetry={() => void open.refetch()}
          place={place}
          onPlace={onPlace}
          onClose={() => {
            // Opened by a link, the panel has no button to hand the keyboard back to.
            if (openQuiz)
              focusRow(
                openQuiz,
                undefined,
                () =>
                  queryClient.isFetching({ queryKey: quizKeys.staff() }) > 0,
              );
            showQuiz(null);
          }}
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
