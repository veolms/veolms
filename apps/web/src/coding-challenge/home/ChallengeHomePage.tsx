import type {
  ChallengeBasicsResponse,
  ChallengeMeResponse,
} from "@veolms/contracts";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { LightningIcon as Lightning } from "@phosphor-icons/react/Lightning";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { LockOpenIcon as LockOpen } from "@phosphor-icons/react/LockOpen";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { Button, buttonClassName } from "../../components/Button";
import { CODE_TONES } from "../../coding-practice/shared/ui";
import { getApiError } from "../../lib/api-error";
import { formatDay } from "../../progress/progressDates";
import { productName } from "../../routing/routeDescriptors";
import { scrollApplicationTo } from "../../shell/applicationScroll";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import {
  useChallengeBasics,
  useChallengeMe,
  useQuickCheck,
  useStartPhase,
} from "../../services/coding-challenge";
import { ChallengeState } from "../shared/ChallengeState";
import { challengePath, plural, viewPath } from "../shared/challenge";
import { MinutesLeft } from "../shared/MinutesLeft";
import "../shared/challenge.css";
import { useLessonFacts, type LessonFacts } from "../video/useLessonFacts";
import {
  basicsLessons,
  basicsPicture,
  challengeModel,
  dayProblems,
  lessonDay,
  nextLesson,
  placeOf,
  type ChallengeModel,
  type Stage,
} from "./challengeModel";
import { Climb, StagePill } from "./Climb";
import { LessonView } from "./LessonView";
import { ListFrame } from "./ListFrame";
import { PatternGrid } from "./PatternGrid";
import { PatternView } from "./PatternView";
import { ProblemList, type Reveal } from "./ProblemList";
import { BELOW, ProblemView } from "./ProblemView";
import { countWord, nextTryText, QuickCheckView } from "./QuickCheckView";
import { NoticeBox, UpNextLesson, UpNextProblem } from "./UpNext";
import { ProblemsButton } from "./Watch";
import { WeekCards } from "./WeekCards";

/** /challenge/<slug>: the Climb, or what was opened from the list beside it. */
export function ChallengeHomePage() {
  const { slug = "" } = useParams();
  const me = useChallengeMe(slug);
  const hasBasics = Boolean(me.data?.prerequisite);
  const basics = useChallengeBasics(slug, { enabled: hasBasics });
  useDocumentTitle(me.data ? `${me.data.title} · ${productName}` : undefined);
  // The home offers it above other cards: shown with them, it pushes nothing
  // down. An answer that does not come holds nothing up.
  const quickCheck = useQuickCheck(slug, {
    enabled: Boolean(me.data?.prerequisite && !me.data.prerequisite.met),
  });
  const ready =
    me.data &&
    (!hasBasics || basics.data) &&
    !(quickCheck.isLoading && quickCheck.failureCount === 0);

  return (
    <main
      data-challenge-page=""
      className={`challenge @container min-w-0 text-(--text) ${CODE_TONES}`}
      aria-labelledby="challenge-home-title"
    >
      {me.data && ready ? (
        <Home key={slug} me={me.data} basics={basics.data} />
      ) : (
        <div className="p-5.5">
          <ChallengeState
            error={me.error ?? basics.error}
            onRetry={() => void (me.error ? me : basics).refetch()}
          />
        </div>
      )}
    </main>
  );
}

const VIEWS = ["problem", "video", "pattern", "quick-check"];
const FROM_CLIMB = { fromClimb: true };

function Home({
  me,
  basics,
}: {
  me: ChallengeMeResponse;
  basics: ChallengeBasicsResponse | undefined;
}) {
  const { view, itemId = null } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const facts = useLessonFacts(basics?.course?.slug);
  const model = useMemo(
    () => challengeModel(me, basics, facts),
    [me, basics, facts],
  );
  const home = challengePath(me.slug);
  const openRow = view === "problem" || view === "video" ? itemId : null;

  const [chosen, setChosen] = useState<number | null>(null);
  const shown = chosen ?? stageOfRow(model, openRow) ?? model.current;
  const [sheet, setSheet] = useState(false);
  const [chapters, setChapters] = useState<HTMLDivElement | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const shownView = useRef(location.pathname);

  // What was opened starts at its top; a row's own stage shows beside it.
  useEffect(() => {
    if (shownView.current !== location.pathname)
      scrollApplicationTo({ top: 0, behavior: "auto" });
    shownView.current = location.pathname;
    if (openRow) setChosen(stageOfRow(model, openRow) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on another view only
  }, [view, itemId]);

  const close = () => {
    const opened = location.pathname;
    // Opened from the Climb, the Climb is the entry before this one.
    if ((location.state as typeof FROM_CLIMB | null)?.fromClimb) navigate(-1);
    else void navigate(home, { replace: true });
    // The focus goes back to what opened it.
    window.setTimeout(
      () =>
        [...document.querySelectorAll<HTMLElement>("[href]")]
          .find((link) => link.getAttribute("href") === opened)
          ?.focus({ preventScroll: true }),
      60,
    );
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!view) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.fullscreenElement ||
        document.querySelector("[aria-modal=true]") ||
        target?.closest("input, textarea, [contenteditable=true]")
      )
        return;
      // Chapters beside the video close first, wherever the focus is.
      const closeChapters = chapters?.querySelector<HTMLElement>(
        "[data-lesson-chapters-panel]:not([inert]) [aria-label='Close chapters']",
      );
      if (closeChapters) closeChapters.click();
      else closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [view, chapters]);

  const showStage = (stage: number) => {
    setChosen(stage);
    // The other stage's Climb is what was asked for, not what is open.
    if (view && stage !== shown) void navigate(home, { replace: true });
  };
  const showSection = (sectionId: string) => {
    setReveal({ sectionId, nonce: Date.now() });
    setSheet(true);
  };

  const middle = view ? (
    <OpenView
      me={me}
      basics={basics}
      model={model}
      facts={facts}
      view={view}
      itemId={itemId}
      chapters={chapters}
      onClose={close}
      onList={() => setSheet(true)}
      onEnter={() => {
        setChosen(null);
        void navigate(home, { replace: true });
      }}
    />
  ) : (
    <StageHome
      me={me}
      basics={basics}
      model={model}
      facts={facts}
      shown={shown}
      onShow={showStage}
      onSection={showSection}
      onList={() => setSheet(true)}
    />
  );

  return (
    <>
      {middle}
      <ListFrame
        sheetOpen={sheet}
        asked={reveal?.nonce}
        onSheetClose={() => setSheet(false)}
        overRef={setChapters}
      >
        {(sheetFrame) => (
          <ProblemList
            model={model}
            shown={shown}
            onShow={showStage}
            activeId={openRow}
            reveal={reveal}
            thumbnail={basicsPicture(basics, facts)}
            replace={Boolean(view)}
            onClose={sheetFrame ? () => setSheet(false) : undefined}
            onPick={
              sheetFrame
                ? (event, link) => {
                    event.preventDefault();
                    sheetFrame.close(() => {
                      setSheet(false);
                      void navigate(link.to, {
                        state: link.state,
                        replace: Boolean(view),
                      });
                    });
                  }
                : undefined
            }
            rowLink={(row) => ({
              to: viewPath(me.slug, row.kind, row.id),
              state: view ? location.state : FROM_CLIMB,
            })}
          />
        )}
      </ListFrame>
    </>
  );
}

const stageOfRow = (model: ChallengeModel, rowId: string | null) =>
  placeOf(model, rowId)?.stage;

/** The words of a closed stage, the same on every screen. */
function gateWords(
  me: ChallengeMeResponse,
  model: ChallengeModel,
  stage: Stage,
) {
  if (!stage.closed) return null;
  const at = model.stages.indexOf(stage);
  const before = model.stages[at - 1];
  if (before?.basics) return `Opens after the ${before.tab} or the quick check`;
  const phases = me.phases;
  const phase = phases.find((one) => one.key === stage.key);
  const last = phases[phases.indexOf(phase!) - 1]?.toDay;
  return `Opens after Day ${last}${
    phase?.minPatternsFound
      ? ` and ${plural(phase.minPatternsFound, "pattern")}`
      : ""
  }`;
}

function OpenView({
  me,
  basics,
  model,
  facts,
  view,
  itemId,
  chapters,
  onClose,
  onList,
  onEnter,
}: {
  me: ChallengeMeResponse;
  basics: ChallengeBasicsResponse | undefined;
  model: ChallengeModel;
  facts: ReadonlyMap<string, LessonFacts>;
  view: string;
  itemId: string | null;
  /** Where a video's chapters open: over the list beside it. */
  chapters: HTMLElement | null;
  onClose: () => void;
  onList: () => void;
  onEnter: () => void;
}) {
  const around = (kind: "problem" | "video" | "pattern", ids: string[]) => {
    const at = ids.indexOf(itemId ?? "");
    const path = (id: string | undefined) =>
      id ? viewPath(me.slug, kind, id) : null;
    return { previous: path(ids[at - 1]), next: path(ids[at + 1]) };
  };
  const common = { onClose, onList };

  if (view === "problem") {
    const items = me.dayPlan.flatMap((day) => day.items);
    const item = items.find((one) => one.assignmentId === itemId);
    const stage = model.stages[stageOfRow(model, itemId) ?? -1];
    if (item && stage)
      return (
        <ProblemView
          key={itemId}
          me={me}
          item={item}
          gate={gateWords(me, model, stage)}
          {...around(
            "problem",
            items.map((one) => one.assignmentId),
          )}
          {...common}
        />
      );
  }
  if (view === "video" && basics) {
    const lessons = basicsLessons(basics);
    const lesson = lessons.find((one) => one.lessonId === itemId);
    if (lesson)
      return (
        <LessonView
          slug={me.slug}
          basics={basics}
          lesson={lesson}
          lessons={lessons}
          isNow={
            Boolean(model.stages[model.current]?.basics) &&
            nextLesson(lessons) === lesson
          }
          facts={facts}
          chapters={chapters}
          {...around(
            "video",
            lessons.map((one) => one.lessonId),
          )}
          {...common}
        />
      );
  }
  if (view === "pattern") {
    const keys = me.patterns.tiles.map((tile) => tile.key);
    const index = keys.indexOf(itemId ?? "");
    if (index >= 0)
      return (
        <PatternView
          me={me}
          model={model}
          index={index}
          {...around("pattern", keys)}
          {...common}
        />
      );
  }
  if (view === "quick-check" && basics && !itemId) {
    const opens = model.stages.find((stage) => !stage.basics);
    if (opens)
      return (
        <QuickCheckView
          me={me}
          basics={basics}
          opens={opens}
          onEnter={onEnter}
          {...common}
        />
      );
  }
  // An address that leads nowhere now, the old track page's among them.
  return <Navigate to={challengePath(me.slug)} replace />;
}

const STAFF_REASONS = {
  course_missing: "The course before Day 1 is gone, so nobody new can get in.",
  no_questions:
    "The course before Day 1 has no published questions, so nobody new can get in.",
  not_published:
    "The course before Day 1 is not published, so nobody new can get in.",
};

/** The Climb of one stage and what matters under it. */
function StageHome({
  me,
  basics,
  model,
  facts,
  shown,
  onShow,
  onSection,
  onList,
}: {
  me: ChallengeMeResponse;
  basics: ChallengeBasicsResponse | undefined;
  model: ChallengeModel;
  facts: ReadonlyMap<string, LessonFacts>;
  shown: number;
  onShow: (stage: number) => void;
  onSection: (sectionId: string) => void;
  onList: () => void;
}) {
  const stage = model.stages[shown]!;
  const isCurrent = shown === model.current;
  const waiting = Boolean(me.prerequisite && !me.prerequisite.met);
  const lessons = basicsLessons(basics);
  const lesson = nextLesson(lessons);
  const basicsAt = model.stages.findIndex((one) => one.basics);
  const phase = me.phases.find((one) => one.key === stage.key);
  const isFirstPhase = phase === me.phases[0];
  const readyStage = model.stages.find((one) => one.ready);
  const problem = me.prerequisite?.problem;
  const staffReason = problem ? (
    <p className="mt-1 font-semibold text-(--text)">
      {STAFF_REASONS[problem]} Only staff see this line.
    </p>
  ) : null;

  // The day being worked on: the learner's own, or an earlier one left open.
  const upDay = me.upNext?.item.day;
  const today = Math.max(1, Math.min(me.dayNumber, upDay ?? me.dayNumber));
  const problems = dayProblems(me, today);
  const unsolved = problems.filter((item) => item.state !== "passed");
  const minutesLeft = unsolved.reduce(
    (sum, item) => sum + item.estimatedMinutes,
    0,
  );

  const quickCheck =
    basics && waiting ? (
      <QuickCheckBox
        slug={me.slug}
        opens={model.stages.find((one) => !one.basics)?.tab ?? ""}
      />
    ) : null;

  let heading: string;
  let pill: ReactNode;
  let below: ReactNode;
  if (stage.basics) {
    const day = lesson && lessonDay(lesson, lessons);
    const left = lesson?.questions.filter((one) => !one.passed).length ?? 0;
    const working = isCurrent && lesson;
    // Gone, not published, or nothing left in it to solve.
    const unavailable = waiting && stage.total === 0;
    const { course, open } = basics!;
    heading = working
      ? `${day} of ${basics!.days}`
      : stage.done
        ? `${stage.tab}, all done`
        : stage.tab;
    pill = working ? (
      <StagePill>
        <ListChecks weight="fill" aria-hidden="true" />
        {plural(left, "question")} left in {day}
      </StagePill>
    ) : unavailable ? (
      <StagePill>
        <Lock weight="fill" aria-hidden="true" />
        Not available right now
      </StagePill>
    ) : (
      <StagePill>
        <CheckCircle weight="fill" aria-hidden="true" />
        {plural(stage.passed, "question")} solved
      </StagePill>
    );
    below = working ? (
      <>
        {open || !course ? (
          <UpNextLesson
            slug={me.slug}
            basics={basics!}
            lesson={lesson}
            lessons={lessons}
            facts={facts}
          />
        ) : (
          <NoticeBox
            icon={Lock}
            title={`You need the course ${course.title}`}
            action={
              <Link
                to={`/courses/${encodeURIComponent(course.slug)}/overview`}
                className={buttonClassName()}
              >
                See the course
              </Link>
            }
          >
            Its videos and questions come before Day 1, and you do not have this
            course yet.
          </NoticeBox>
        )}
        {quickCheck}
        <WeekCards
          me={me}
          day={{
            name: day!,
            solved: lesson.questions.length - left,
            total: lesson.questions.length,
          }}
        />
      </>
    ) : unavailable ? (
      <NoticeBox icon={Lock} title="This course is not available right now">
        It comes before Day 1. Come back later: what you have solved is kept.
        {staffReason}
      </NoticeBox>
    ) : (
      <NoticeBox
        icon={CheckCircle}
        iconClass="text-(--pass)"
        title="Everything here stays open"
        action={
          model.current === shown ? null : (
            <Button variant="helper" onClick={() => onShow(model.current)}>
              Go to {model.stages[model.current]!.tab}
            </Button>
          )
        }
      >
        Come back to any video or question when you want to practise the basics
        again.
      </NoticeBox>
    );
  } else if (stage.closed) {
    heading = stage.tab.replace("–", " to ");
    const canStart = stage.ready;
    pill = (
      <StagePill>
        {canStart ? (
          <LockOpen weight="fill" aria-hidden="true" />
        ) : (
          <Lock weight="fill" aria-hidden="true" />
        )}
        {canStart ? "Ready to start" : isFirstPhase ? "Locked" : "Optional"}
      </StagePill>
    );
    below = canStart ? (
      <StartPhaseBox me={me} stage={stage} />
    ) : (
      <>
        <NoticeBox
          icon={Lock}
          title={gateWords(me, model, stage)!}
          action={
            isFirstPhase && basicsAt >= 0 && lesson ? (
              <Button onClick={() => onShow(basicsAt)}>
                Go on with {lessonDay(lesson, lessons)}
              </Button>
            ) : null
          }
        >
          {isFirstPhase
            ? `${me.prerequisite!.passed} of ${plural(me.prerequisite!.total, "question")} solved so far.`
            : `You have found ${me.patterns.found} of the ${me.patterns.total} patterns so far. ${phase?.intro ?? ""}`}
          {isFirstPhase ? staffReason : null}
        </NoticeBox>
        {isFirstPhase ? (
          <>
            {quickCheck}
            <PatternGrid me={me} locked />
          </>
        ) : null}
      </>
    );
  } else {
    const planned = me.status === "planned" && me.startsOn;
    // A timed day has its own clock: no other time beside it.
    const timed =
      me.mock &&
      (me.mock.endsAt ? (
        <MinutesLeft endsAt={me.mock.endsAt} />
      ) : me.mock.day === today ? (
        `Day ${today} is timed`
      ) : null);
    heading = isCurrent
      ? `Day ${today} of ${phase!.toDay}`
      : stage.done
        ? `${stage.tab}, all done`
        : stage.tab;
    pill = (
      <StagePill>
        {stage.done ? (
          <CheckCircle weight="fill" aria-hidden="true" />
        ) : (
          <Clock weight="fill" aria-hidden="true" />
        )}
        {planned
          ? `Starts ${formatDay(me.startsOn!)}`
          : stage.done || !isCurrent
            ? `${plural(stage.passed, "problem")} solved`
            : unsolved.length > 0
              ? (timed ?? `${minutesLeft} min left in Day ${today}`)
              : `Day ${today} is done`}
      </StagePill>
    );
    below = (
      <>
        {isCurrent ? <UpNextProblem me={me} today={today} /> : null}
        {isCurrent && !me.upNext && readyStage ? (
          <StartPhaseBox me={me} stage={readyStage} />
        ) : null}
        {isCurrent ? (
          <WeekCards
            me={me}
            day={
              problems.length > 0
                ? {
                    name: `Day ${today}`,
                    solved: problems.length - unsolved.length,
                    total: problems.length,
                  }
                : null
            }
          />
        ) : null}
        <PatternGrid me={me} locked={false} />
      </>
    );
  }

  return (
    <>
      <Climb
        key={stage.key}
        stage={stage}
        heading={heading}
        pill={pill}
        last={!stage.basics}
        onStep={onSection}
        foot={<ProblemsButton onOpen={onList} />}
      />
      <div className={BELOW}>{below}</div>
    </>
  );
}

/** The next stage is earned; it starts when the learner says so. */
function StartPhaseBox({
  me,
  stage,
}: {
  me: ChallengeMeResponse;
  stage: Stage;
}) {
  const start = useStartPhase(me.slug, stage.key);
  const phase = me.phases.find((one) => one.key === stage.key);
  return (
    <NoticeBox
      icon={LockOpen}
      iconClass="text-(--gold)"
      title={`${stage.tab} are ready for you`}
      action={
        <Button disabled={start.isPending} onClick={() => start.mutate()}>
          Start {stage.tab}
        </Button>
      }
    >
      {phase?.intro}
      {start.error ? (
        <p role="alert" className="text-rose-500">
          {getApiError(start.error).message}
        </p>
      ) : null}
    </NoticeBox>
  );
}

/** The way into the quick check, and back into one that is running. */
function QuickCheckBox({ slug, opens }: { slug: string; opens: string }) {
  const { data } = useQuickCheck(slug);
  if (!data || !["ready", "running", "tomorrow"].includes(data.status))
    return null;
  const passed = data.running?.questions.filter(
    (question) => question.state === "passed",
  ).length;
  return (
    <NoticeBox
      icon={Lightning}
      iconClass="text-(--hue-cyan)"
      title={
        data.running
          ? `Quick check: ${passed} of ${data.running.questions.length} solved`
          : "Already know the basics?"
      }
      action={
        <Link
          to={viewPath(slug, "quick-check")}
          state={FROM_CLIMB}
          className={buttonClassName({ variant: "helper" })}
        >
          {data.running
            ? "Go on with the check"
            : data.status === "tomorrow"
              ? "See what to watch"
              : "Take the quick check"}
        </Link>
      }
    >
      {data.running
        ? `Solve them all and ${opens} open.`
        : data.status === "tomorrow"
          ? `Your last try missed some topics. A new one opens ${nextTryText(data.nextTryAt!)}.`
          : `${countWord(data.topics.length)} ${data.topics.length === 1 ? "question" : "questions"}, about ${data.minutes} min. Get them all right and ${opens} open now.`}
    </NoticeBox>
  );
}
