import {
  EDITOR_RETURN_INDEX_KEY,
  EDITOR_RETURN_STATE_KEY,
} from "../courses/editorReturn";
import {
  beneathBackEntry,
  getHistoryIndex,
  onItemStep,
} from "../navigation/useBackDismiss";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { GaugeIcon as Gauge } from "@phosphor-icons/react/Gauge";
import { StudentIcon as Student } from "@phosphor-icons/react/Student";
import { Button } from "../components/Button";
import {
  EmptyState,
  LoadingCards,
  SectionHeading,
  StatCard,
} from "../components/analytics/StatTiles";
import { ElevatedCard, elevatedCardClasses } from "../components/ElevatedCard";
import { getLessonEditPath } from "../courses/courseEditorRouting";
import { useCapabilities } from "../services/authorization/authorization.queries";
import { useMyQuizAssignments, useQuizHistory } from "../services/quizzes";
import { StaffQuizzesPage } from "./staff/StaffQuizzesPage";

interface Props {
  role: "student" | "creator";
  /** The quiz open in the panel; none when closed. */
  openQuiz?: string | null;
  onNavigatePage?: (destination: string) => void;
}

type LearnerFilter = "all" | "todo" | "in_progress" | "completed";

const surfaceClass = `${elevatedCardClasses} text-(--text)`;

function percent(value: number | null | undefined) {
  return `${Math.round(value ?? 0)}%`;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

export function QuizAnalyticsPage({
  role,
  openQuiz = null,
  onNavigatePage,
}: Props) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const capabilities = useCapabilities({ enabled: role === "creator" });
  // A team member without quiz.read (a thumbnail editor) sees the quizzes
  // they take, as a learner does, not an authoring page they cannot use.
  // Nothing is asked for until that is known.
  if (role === "creator" && !capabilities.isFetched) return null;
  if (role === "creator" && capabilities.can("quiz.read")) {
    return (
      <StaffQuizzesPage
        openQuiz={openQuiz}
        creating={pathname === "/quizzes/create"}
        onNavigatePage={onNavigatePage}
        // Replaced, so that Back from the editor leaves the closed form out.
        onWriteQuiz={(courseId, lessonId, quizTitle) =>
          // On a phone the form is a sheet with its own step for Back, which
          // goes first: the replace then takes the form's own entry.
          beneathBackEntry(
            () =>
              void navigate(getLessonEditPath(courseId, lessonId, "quiz"), {
                replace: true,
                state: {
                  // No title when an earlier quiz of the lesson is reopened.
                  ...(quizTitle ? { quizTitle } : {}),
                  // The editor's Back returns to the list as it was
                  // filtered: it lies right behind a form opened from it.
                  [EDITOR_RETURN_STATE_KEY]: `/quizzes${window.location.search}`,
                  [EDITOR_RETURN_INDEX_KEY]: onItemStep()
                    ? getHistoryIndex() - 1
                    : null,
                },
              }),
          )
        }
      />
    );
  }
  return <LearnerQuizDashboard onNavigatePage={onNavigatePage} />;
}

function QuizPageHeader({
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="pt-2 sm:pt-0 flex flex-col gap-3.5 sm:gap-5 border-b border-(--border) pb-4.5 sm:pb-7 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <h1 className="text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)">
          {title}
        </h1>
        <p className="mt-1.5 max-w-2xl text-[0.88rem] leading-6 text-(--muted)">
          {description}
        </p>
      </div>
      {action ? (
        <div className="shrink-0 pt-2 pb-0.5 sm:py-0">{action}</div>
      ) : null}
    </header>
  );
}

function LearnerQuizDashboard({
  onNavigatePage,
}: Pick<Props, "onNavigatePage">) {
  const assignments = useMyQuizAssignments();
  const history = useQuizHistory();
  const [filter, setFilter] = useState<LearnerFilter>("all");
  const available = assignments.data?.assignments ?? [];
  const attempts = history.data ?? [];
  const assignmentsFailed = assignments.isError && !assignments.data;
  const historyFailed = history.isError && !history.data;
  const completed = attempts.filter((item) => item.status === "graded");
  const passed = completed.filter((item) => item.passed).length;
  const average = completed.length
    ? completed.reduce((sum, item) => sum + item.score, 0) / completed.length
    : 0;
  const best = completed.length
    ? Math.max(...completed.map((item) => item.score))
    : 0;
  const filtered = available.filter(
    (assignment) =>
      filter === "all" ||
      (filter === "todo" && assignment.attemptCount === 0) ||
      (filter === "in_progress" && Boolean(assignment.activeAttemptId)) ||
      (filter === "completed" &&
        assignment.latestAttemptStatus !== null &&
        assignment.latestAttemptStatus !== "in_progress"),
  );

  return (
    <main
      data-quiz-surface=""
      className="mx-auto grid w-full max-w-[1800px] gap-6"
      aria-labelledby="quiz-dashboard-title"
    >
      <QuizPageHeader
        title="Quizzes and results"
        description="Keep your momentum, pick up unfinished assessments, and review the progress you have already earned."
      />
      <div className="grid gap-2 sm:gap-3 grid-cols-2 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          icon={<ChartBar size={20} weight="bold" />}
          label="Assigned"
          value={available.length}
          detail="Across your courses"
        />
        <StatCard
          icon={<Clock size={20} weight="bold" />}
          label="To do"
          value={available.filter((item) => item.attemptCount === 0).length}
          detail="Ready to start"
        />
        <StatCard
          icon={<CheckCircle size={20} weight="bold" />}
          label="Completed"
          value={completed.length}
          detail={`${passed} passed`}
          tone="success"
        />
        <StatCard
          icon={<Gauge size={20} weight="bold" />}
          label="Average score"
          value={percent(average)}
          detail="Across graded attempts"
        />
        <div className="col-span-2 sm:col-span-1">
          <StatCard
            icon={<Student size={20} weight="bold" />}
            label="Best score"
            value={percent(best)}
            detail="Your personal high"
          />
        </div>
      </div>
      <section
        className={`${surfaceClass} overflow-hidden`}
        aria-labelledby="assigned-quizzes-title"
      >
        <div className="flex flex-col gap-3 border-b border-(--border) p-3 sm:p-7 md:flex-row md:items-center md:justify-between">
          <div>
            <h2
              id="assigned-quizzes-title"
              className="text-lg sm:text-xl font-semibold"
            >
              Your assessments
            </h2>
            <p className="mt-0.5 sm:mt-1 text-xs sm:text-sm text-(--muted)">
              Required work and optional practice in one place.
            </p>
          </div>
          <FilterTabs
            label="Quiz filters"
            value={filter}
            onChange={setFilter}
            options={[
              ["all", "All"],
              ["todo", "To do"],
              ["in_progress", "In progress"],
              ["completed", "Completed"],
            ]}
          />
        </div>
        <div className="grid gap-2.5 sm:gap-3 p-3 sm:grid-cols-2 sm:p-7 xl:grid-cols-3">
          {assignments.isLoading ? (
            <LoadingCards />
          ) : (
            filtered.map((assignment) => (
              <LearnerQuizCard
                key={assignment.id}
                assignment={assignment}
                onOpen={() =>
                  onNavigatePage?.(
                    `/learn/${encodeURIComponent(assignment.courseId)}?lessonId=${encodeURIComponent(assignment.lessonId)}&view=quiz`,
                  )
                }
              />
            ))
          )}
          {assignmentsFailed ? (
            // A failed request used to read as "No quizzes assigned yet".
            <div className="sm:col-span-2 xl:col-span-3">
              <EmptyState
                icon={<ChartBar size={22} />}
                title="Quizzes could not be loaded"
                message="Please check your connection and try again."
                action={
                  <Button onClick={() => void assignments.refetch()}>
                    Try again
                  </Button>
                }
              />
            </div>
          ) : !assignments.isLoading && filtered.length === 0 ? (
            <div className="sm:col-span-2 xl:col-span-3">
              <EmptyState
                icon={<ChartBar size={22} />}
                title={
                  available.length
                    ? "Nothing in this view"
                    : "No quizzes assigned yet"
                }
                message={
                  available.length
                    ? "Try another filter to see your assessment activity."
                    : "When an instructor assigns a quiz to one of your courses, it will appear here."
                }
              />
            </div>
          ) : null}
        </div>
      </section>
      <section
        className={`${surfaceClass} overflow-hidden`}
        aria-labelledby="quiz-history-title"
      >
        <SectionHeading
          title="Recent history"
          description="Your latest submitted attempts."
        />
        <div className="divide-y divide-(--border)">
          {attempts.slice(0, 6).map((attempt) => (
            <div
              key={attempt.id}
              className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-7 sm:py-4"
            >
              <div>
                <p className="text-sm font-semibold">
                  Attempt {attempt.attemptNumber}
                </p>
                <p className="mt-1 text-xs text-(--muted)">
                  {attempt.submittedAt
                    ? formatDate(attempt.submittedAt)
                    : "In progress"}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${attempt.passed ? "bg-emerald-500/12 text-emerald-500" : attempt.status === "graded" ? "bg-red-500/12 text-red-400" : "bg-(--canvas) text-(--muted)"}`}
              >
                {attempt.status === "graded"
                  ? `${percent(attempt.score)} · ${attempt.passed ? "Passed" : "Not passed"}`
                  : attempt.status.replaceAll("_", " ")}
              </span>
            </div>
          ))}
          {historyFailed ? (
            // A failed request used to read as an empty history.
            <EmptyState
              compact
              icon={<Clock size={22} />}
              title="Your history could not be loaded"
              message="Please check your connection and try again."
              action={
                <Button onClick={() => void history.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : attempts.length === 0 ? (
            <EmptyState
              compact
              icon={<Clock size={22} />}
              title="Your history is empty"
              message="Completed attempts will appear here."
            />
          ) : null}
        </div>
      </section>
    </main>
  );
}

function LearnerQuizCard({
  assignment,
  onOpen,
}: {
  assignment: NonNullable<
    Awaited<ReturnType<typeof useMyQuizAssignments>>["data"]
  >["assignments"][number];
  onOpen: () => void;
}) {
  const unavailable = Boolean(
    (assignment.availableFrom &&
      Date.parse(assignment.availableFrom) > Date.now()) ||
    (assignment.availableUntil &&
      Date.parse(assignment.availableUntil) < Date.now()),
  );
  const complete =
    assignment.latestAttemptStatus === "graded" ||
    assignment.latestAttemptStatus === "submitted" ||
    assignment.latestAttemptStatus === "expired";
  const action = assignment.activeAttemptId
    ? "Resume quiz"
    : unavailable
      ? "Unavailable"
      : assignment.attemptCount >= assignment.maxAttempts
        ? "Attempts used"
        : assignment.attemptCount
          ? "Try again"
          : "Start quiz";
  return (
    <ElevatedCard
      as="article"
      className="flex min-h-56 flex-col p-3 sm:p-5 transition-all duration-200 hover:-translate-y-0.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-(--accent)/12 text-(--accent-ink,var(--accent))">
          <ChartBar size={20} weight="bold" />
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-[0.08em] ${
            assignment.activeAttemptId
              ? "bg-amber-500/12 text-amber-500 border border-amber-500/20"
              : complete
                ? assignment.latestPassed
                  ? "bg-emerald-500/12 text-emerald-500 border border-emerald-500/20"
                  : "bg-red-500/12 text-red-400 border border-red-500/20"
                : "bg-(--canvas) text-(--muted) border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
          }`}
        >
          {assignment.activeAttemptId
            ? "In progress"
            : complete
              ? assignment.latestPassed
                ? "Passed"
                : "Review"
              : "To do"}
        </span>
      </div>
      <div className="mt-5">
        <h3 className="line-clamp-2 text-base font-bold text-(--text) tracking-tight">
          {assignment.quizTitle}
        </h3>
        <p className="mt-1 line-clamp-1 text-xs text-(--muted)">
          {assignment.courseTitle} · {assignment.lessonTitle}
        </p>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
        <div>
          <p className="text-[0.68rem] uppercase tracking-[0.12em] text-(--muted) font-semibold">
            Best score
          </p>
          <p className="mt-1 font-bold text-(--text)">
            {percent(assignment.bestScore)}
          </p>
        </div>
        <div>
          <p className="text-[0.68rem] uppercase tracking-[0.12em] text-(--muted) font-semibold">
            Attempts
          </p>
          <p className="mt-1 font-bold text-(--text)">
            {assignment.attemptCount} / {assignment.maxAttempts}
          </p>
        </div>
      </div>
      <Button
        onClick={onOpen}
        disabled={
          unavailable ||
          (!assignment.activeAttemptId &&
            assignment.attemptCount >= assignment.maxAttempts)
        }
        className="mt-4 w-full h-10 font-semibold"
      >
        {action}
        <ArrowRight size={17} weight="bold" />
      </Button>
    </ElevatedCard>
  );
}

/**
 * A row of filter tabs on a sunken track, the selected one raised: the
 * learner's quiz filters and the Student outcomes filter. A count, when
 * given, follows the label.
 */
function FilterTabs<Value extends string>({
  label,
  value,
  onChange,
  options,
  compact = false,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly (readonly [Value, string, number?])[];
  /**
   * Equal tabs across the track's width, each count under its label, so
   * they fit a narrow column without wrapping.
   */
  compact?: boolean;
}) {
  return (
    <div
      className={`${compact ? "grid auto-cols-fr grid-flow-col" : "flex flex-wrap"} gap-1 rounded-lg border border-(--border) bg-(--canvas) p-1`}
      role="tablist"
      aria-label={label}
    >
      {options.map(([key, text, count]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`rounded-md text-xs font-semibold ${compact ? "flex min-w-0 flex-col items-center px-1.5 py-1.5" : "px-2.5 py-1 sm:px-3 sm:py-1.5"} ${value === key ? "bg-(--surface) text-(--text) shadow-sm" : "text-(--muted) hover:text-(--text)"}`}
        >
          <span
            className={compact ? "max-w-full text-center leading-4" : undefined}
          >
            {text}
          </span>
          {count === undefined ? null : (
            <span
              className={`tabular-nums text-(--muted) ${compact ? "mt-0.5 text-[0.68rem] leading-3.5 font-medium" : "ml-1.5"}`}
            >
              {count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
