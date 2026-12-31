import type {
  AssignmentChallengeResponse,
  ChallengeBasicsResponse,
  ChallengeDefinition,
  ChallengeItemState,
  ChallengeItemView,
  ChallengeMeResponse,
  ChallengeOverviewResponse,
  ChallengePatternsResponse,
  CodingDifficulty,
  CodingExerciseKind,
  CourseChallengeResponse,
} from "@veolms/contracts";
import {
  doneDays,
  hidesPattern,
  patternSecret,
  phaseDone,
  ruleItem,
  type LearnerProgress,
  type Prerequisite,
} from "./challenge.progress.ts";
import {
  addDays,
  challengeDayDate,
  challengeDayNumber,
  localDate,
  openStates,
  patternProgress,
  phaseUnlock,
  sectionsOf,
  weekStart,
} from "./challenge.rules.ts";

/**
 * What a learner reads about a challenge, built from facts already loaded.
 * A hidden problem's pattern is named in one place only, `patternOf`, and
 * only once the learner may be told it (`patternSecret`).
 */

type Item = LearnerProgress["items"][number];
type Phase = ChallengeDefinition["phases"][number];
type LearningDay = { seconds: number; goalMet: boolean };

export interface BoardInput {
  def: ChallengeDefinition;
  progress: LearnerProgress;
  /** False while the course before Day 1 is not passed. */
  prerequisiteMet: boolean;
  today: string;
}

/** The learner's day, and how many days they signed up for. */
export function dayCount(
  def: ChallengeDefinition,
  enrolments: LearnerProgress["enrolments"],
  today: string,
) {
  const enrolled = def.phases.flatMap((phase) => {
    const row = enrolments.find((e) => e.phase_key === phase.key);
    return row ? [{ ...phase, startedOn: row.started_on }] : [];
  });
  const running = enrolled.filter((phase) => phase.startedOn <= today).at(-1);
  const status: ChallengeMeResponse["status"] = running
    ? "active"
    : enrolled.length > 0
      ? "planned"
      : "not_started";
  return {
    status,
    started: enrolled.length > 0,
    startsOn:
      status === "planned"
        ? enrolled.map((phase) => phase.startedOn).sort()[0]!
        : null,
    dayNumber: running ? challengeDayNumber(running, today) : 0,
    days: (enrolled.at(-1) ?? def.phases[0]!).toDay,
  };
}

/** Each item's state and view: what every response is put together from. */
export function buildBoard(input: BoardInput) {
  const { def, progress } = input;
  const { passed, confirmed, unavailable } = progress;
  const items = new Map(progress.items.map((i) => [i.assignment_id, i]));
  const patterns = new Map(def.patterns.map((p) => [p.key, p]));
  // As the gates do: the first phase opens by itself once the way is clear.
  const startedPhases = new Set(
    input.prerequisiteMet
      ? [...progress.startedPhases, def.phases[0]!.key]
      : [],
  );
  const open = openStates(progress.items.map(ruleItem), {
    passed,
    unavailable,
    startedPhases,
  });

  const stateOf = (item: Item): ChallengeItemState => {
    const id = item.assignment_id;
    if (unavailable.has(id)) return "unavailable";
    if (confirmed.has(id)) return "passed";
    if (progress.states.get(id)?.pendingPass) return "pending_check";
    if (passed.has(id)) return "needs_check";
    return open.get(id)!.open ? "open" : "locked";
  };

  const lines = new Map(def.items.map((i) => [i.assignmentId, i.line]));

  const patternOf = (item: Item) => {
    if (patternSecret(progress, item)) return null;
    const pattern = patterns.get(item.pattern_key);
    return pattern ? { key: pattern.key, name: pattern.name } : null;
  };

  const view = (item: Item): ChallengeItemView => {
    const id = item.assignment_id;
    const state = stateOf(item);
    const waitingId = state === "locked" ? open.get(id)!.waitingFor : null;
    const waiting = waitingId ? items.get(waitingId) : undefined;
    return {
      assignmentId: id,
      title: item.title,
      difficulty: item.difficulty as CodingDifficulty,
      kind: item.kind as CodingExerciseKind,
      type: item.problem_type,
      estimatedMinutes: item.estimated_minutes,
      line: lines.get(id) ?? null,
      state,
      waitingFor: waiting
        ? { assignmentId: waiting.assignment_id, title: waiting.title }
        : null,
      day: item.day,
      hidden: hidesPattern(progress, item),
      pattern: patternOf(item),
      partOneAssignmentId: item.part_one_assignment_id,
    };
  };

  return {
    ...input,
    unavailable,
    items,
    patterns,
    open,
    stateOf,
    patternOf,
    view,
  };
}

export type Board = ReturnType<typeof buildBoard>;

const byPlan = (a: Item, b: Item) =>
  (a.day ?? Infinity) - (b.day ?? Infinity) || a.position - b.position;

/** The phases whose patterns count for the learner: the first when none. */
function countedPhases({ def, progress }: Board) {
  const started = def.phases.filter((p) => progress.startedPhases.has(p.key));
  return started.length > 0 ? started : [def.phases[0]!];
}

function progressOfPatterns(board: Board) {
  return patternProgress(
    board.progress.finds,
    board.def.patterns.map((p) => p.key),
    board.def.settings.solvesToFind,
  );
}

function patternTiles(board: Board) {
  const found = progressOfPatterns(board);
  const keys = new Set(countedPhases(board).map((p) => p.key));
  return board.def.patterns
    .filter((p) => keys.has(p.phaseKey))
    .map((p) => ({
      key: p.key,
      name: p.name,
      picture: p.picture ?? null,
      icon: p.icon ?? null,
      ...found.get(p.key)!,
    }));
}

function sectionViews({ def, progress, unavailable }: Board) {
  return sectionsOf(def).map(({ phaseKey, partKey, fromDay, toDay }) => {
    const own = progress.items.filter(
      (item) =>
        item.day !== null &&
        item.day >= fromDay &&
        item.day <= toDay &&
        item.part_one_assignment_id === null &&
        !unavailable.has(item.assignment_id),
    );
    const part = def.parts.find((p) => p.key === partKey);
    return {
      phaseKey,
      part: part
        ? {
            key: part.key,
            name: part.name,
            shortName: part.shortName ?? null,
            icon: part.icon ?? null,
            job: part.job,
            worksText: part.worksText,
          }
        : null,
      fromDay,
      toDay,
      passed: own.filter((item) => progress.confirmed.has(item.assignment_id))
        .length,
      total: own.length,
    };
  });
}

/** Not found yet, the most finds first; ties stay in the file's order. */
function closest(
  tiles: { key: string; name: string; finds: number; found: boolean }[],
) {
  return tiles
    .filter((tile) => !tile.found)
    .toSorted((a, b) => b.finds - a.finds)
    .map((tile) => ({
      patternKey: tile.key,
      name: tile.name,
      finds: tile.finds,
    }));
}

const stagesOf = (items: Item[]) =>
  Map.groupBy(items.toSorted(byPlan), (item) => item.stage ?? 1);

function partViews(board: Board) {
  const { def, progress } = board;
  return def.parts.map((part) => {
    const items = progress.items
      .filter((item) => item.part_key === part.key)
      .toSorted(byPlan);
    const stages = [...stagesOf(items)]
      .sort(([a], [b]) => a - b)
      .map(([stage, list]) => {
        const needed = list.filter(
          (item) => !board.unavailable.has(item.assignment_id),
        );
        return {
          stage,
          built:
            needed.length > 0 &&
            needed.every((item) => progress.passed.has(item.assignment_id)),
          items: list.map(board.view),
        };
      });
    // A stage nobody can open does not keep the part from working.
    const standing = stages.filter((stage) =>
      stage.items.some((item) => item.state !== "unavailable"),
    );
    const days = items.flatMap((item) => (item.day === null ? [] : [item.day]));
    const shown = new Set(
      items.filter((i) => !hidesPattern(progress, i)).map((i) => i.pattern_key),
    );
    const state: "working" | "in_progress" | "locked" =
      standing.length > 0 && standing.every((stage) => stage.built)
        ? "working"
        : stages.some((stage) =>
              stage.items.some(
                (item) =>
                  item.state !== "locked" && item.state !== "unavailable",
              ),
            )
          ? "in_progress"
          : "locked";
    return {
      key: part.key,
      phaseKey: def.phases.find((p) => p.projectKey === part.projectKey)!.key,
      name: part.name,
      job: part.job,
      worksText: part.worksText,
      state,
      fromDay: days.length > 0 ? Math.min(...days) : null,
      toDay: days.length > 0 ? Math.max(...days) : null,
      patterns: def.patterns
        .filter((p) => shown.has(p.key))
        .map((p) => ({ key: p.key, name: p.name })),
      stages,
    };
  });
}

/** Path first; a "make it fast" never holds the learner, so those come last. */
function upNextItem(board: Board) {
  const waiting = board.progress.items
    .filter(
      (item) =>
        !item.is_check &&
        !board.progress.passed.has(item.assignment_id) &&
        !board.unavailable.has(item.assignment_id) &&
        board.open.get(item.assignment_id)!.open,
    )
    .toSorted(byPlan);
  return (
    waiting.find((item) => item.part_one_assignment_id === null) ?? waiting[0]
  );
}

function partPlace(board: Board, item: Item) {
  const part = board.def.parts.find((p) => p.key === item.part_key);
  return {
    partName: part?.name ?? null,
    stage: part ? (item.stage ?? 1) : null,
    stagesInPart: part
      ? stagesOf(board.progress.items.filter((i) => i.part_key === part.key))
          .size
      : null,
  };
}

const phaseView = (def: ChallengeDefinition, phase: Phase) => {
  const project = def.projects.find((p) => p.key === phase.projectKey)!;
  return {
    key: phase.key,
    title: phase.title,
    fromDay: phase.fromDay,
    toDay: phase.toDay,
    intro: phase.intro ?? null,
    minPatternsFound: phase.unlock?.minPatternsFound ?? null,
    project: { name: project.name, description: project.description },
  };
};

const phaseOfDay = (def: ChallengeDefinition, day: number) =>
  def.phases.find((p) => day >= p.fromDay && day <= p.toDay)!;

/** The learner's date for a day; null until its phase is started. */
function dateOfDay(board: Board, day: number) {
  const phase = phaseOfDay(board.def, day);
  const row = board.progress.enrolments.find((e) => e.phase_key === phase.key);
  return row
    ? challengeDayDate({ ...phase, startedOn: row.started_on }, day)
    : null;
}

export interface MeInput {
  challenge: { id: string; slug: string };
  courseSlug: string;
  goalSeconds: number;
  streak: number;
  learning: ReadonlyMap<string, LearningDay>;
  timeZone: string;
  prerequisite: Prerequisite | null;
  /** Staff are told why the course before Day 1 keeps it closed. */
  isManager: boolean;
  completions: { phase_key: string; completed_at: Date }[];
  mockStarts: { day: number; started_at: Date; ends_at: Date }[];
  now: Date;
}

/** The first later phase not started, once everything before it is done. */
function nextPhaseView(board: Board, completions: MeInput["completions"]) {
  const { def, progress } = board;
  const index = def.phases.findIndex(
    (phase, i) => i > 0 && !progress.startedPhases.has(phase.key),
  );
  if (index < 0) return null;
  const phase = def.phases[index]!;
  const earlier = def.phases.slice(0, index);
  const complete = earlier.every(
    (before) =>
      completions.some((row) => row.phase_key === before.key) ||
      phaseDone(progress, before.key),
  );
  if (!complete) return null;

  const keys = new Set(earlier.map((p) => p.key));
  const found = progressOfPatterns(board);
  const tiles = def.patterns
    .filter((p) => keys.has(p.phaseKey))
    .map((p) => ({ key: p.key, name: p.name, ...found.get(p.key)! }));
  const foundInEarlier = tiles.filter((tile) => tile.found).length;
  const needed = phase.unlock?.minPatternsFound ?? 0;
  return {
    key: phase.key,
    title: phase.title,
    ...phaseUnlock({
      earlierComplete: true,
      foundInEarlier,
      minPatternsFound: needed,
    }),
    found: foundInEarlier,
    needed,
    closest: closest(tiles),
    checks: progress.items
      .filter((i) => i.is_check && i.phase_key === earlier.at(-1)!.key)
      .toSorted(byPlan)
      .map((i) => ({
        assignmentId: i.assignment_id,
        title: i.title,
        state: board.stateOf(i),
      })),
  };
}

/**
 * One problem passed at least a week ago, the longest untouched first. Once a
 * due one is passed again today, that is the day's revisit, done.
 */
function revisitView(board: Board, timeZone: string) {
  const dueBy = addDays(board.today, -7);
  const due = board.progress.items
    .flatMap((item) => {
      const state = board.progress.states.get(item.assignment_id);
      if (
        !state?.firstPassedAt ||
        board.unavailable.has(item.assignment_id) ||
        localDate(state.firstPassedAt, timeZone) > dueBy
      )
        return [];
      return [{ item, last: state.lastPassedAt ?? state.firstPassedAt }];
    })
    .sort((a, b) => a.last.getTime() - b.last.getTime());
  const done = due.find((d) => localDate(d.last, timeZone) === board.today);
  const pick = done ?? due[0];
  if (!pick) return null;
  return {
    assignmentId: pick.item.assignment_id,
    title: pick.item.title,
    passedOn: localDate(pick.last, timeZone),
    doneToday: Boolean(done),
  };
}

export function presentMe(board: Board, input: MeInput): ChallengeMeResponse {
  const { def, progress, today } = board;
  const { status, startsOn, dayNumber, days } = dayCount(
    def,
    progress.enrolments,
    today,
  );
  const next = upNextItem(board);
  const nextDay = def.dayPlan.find((d) => d.day === next?.day);
  const mockStart = input.mockStarts.find((m) => m.day === nextDay?.day);
  const done = doneDays(board.progress);
  const tiles = patternTiles(board);
  const monday = weekStart(today);
  const learned = (date: string | null) =>
    (date && input.learning.get(date)) || { seconds: 0, goalMet: false };
  return {
    id: input.challenge.id,
    slug: input.challenge.slug,
    title: def.title,
    courseSlug: input.courseSlug,
    status,
    startsOn,
    dayNumber,
    days,
    today,
    goalSeconds: input.goalSeconds,
    prerequisite: input.prerequisite && {
      ...input.prerequisite.state,
      problem: input.isManager ? input.prerequisite.problem : null,
    },
    sections: sectionViews(board),
    upNext: next
      ? {
          item: board.view(next),
          dayKind: nextDay!.kind,
          dayLabel: nextDay!.label ?? null,
          ...partPlace(board, next),
        }
      : null,
    mock:
      nextDay?.kind === "mock"
        ? {
            day: nextDay.day,
            minutes: nextDay.minutes!,
            startedAt: mockStart?.started_at.toISOString() ?? null,
            endsAt: mockStart?.ends_at.toISOString() ?? null,
            serverNow: input.now.toISOString(),
          }
        : null,
    phases: def.phases.map((phase) => {
      const row = progress.enrolments.find((e) => e.phase_key === phase.key);
      const completion = input.completions.find(
        (c) => c.phase_key === phase.key,
      );
      return {
        ...phaseView(def, phase),
        started: Boolean(row),
        startedOn: row?.started_on ?? null,
        completedAt: completion?.completed_at.toISOString() ?? null,
      };
    }),
    parts: partViews(board),
    dayPlan: def.dayPlan
      .toSorted((a, b) => a.day - b.day)
      .map((entry) => {
        const date = dateOfDay(board, entry.day);
        const day = learned(date);
        const items = progress.items
          .filter((item) => item.day === entry.day)
          .toSorted(byPlan);
        return {
          day: entry.day,
          phaseKey: phaseOfDay(def, entry.day).key,
          kind: entry.kind,
          label: entry.label ?? null,
          minutes: entry.minutes ?? null,
          date,
          goalMet: day.goalMet,
          learnedSeconds: day.seconds,
          done: done.has(entry.day),
          otherItems: items
            .filter((item) => item.part_key === null)
            .map(board.view),
          items: items.map(board.view),
        };
      }),
    week: {
      days: Array.from({ length: 7 }, (_, i) => {
        const date = addDays(monday, i);
        const day = learned(date);
        return { date, goalMet: day.goalMet, learnedSeconds: day.seconds };
      }),
      streak: input.streak,
    },
    patterns: {
      found: tiles.filter((t) => t.found).length,
      total: tiles.length,
      solvesToFind: def.settings.solvesToFind,
      tiles,
      closestNext: closest(tiles).find((p) => p.finds > 0) ?? null,
    },
    revisit: revisitView(board, input.timeZone),
    nextPhase: nextPhaseView(board, input.completions),
    settings: def.settings,
  };
}

export function presentPatterns(
  board: Board,
  courseSlug: string,
): ChallengePatternsResponse {
  const { def, progress } = board;
  const found = progressOfPatterns(board);
  const tiles = patternTiles(board);
  // Only problems that show their name: a hidden one is tied to no pattern.
  const shown = progress.items
    .filter((item) => !hidesPattern(progress, item) && !item.is_check)
    .toSorted(byPlan);
  return {
    title: def.title,
    courseSlug,
    found: tiles.filter((t) => t.found).length,
    total: tiles.length,
    solvesToFind: def.settings.solvesToFind,
    patterns: def.patterns.map((pattern) => {
      const own = shown.filter((item) => item.pattern_key === pattern.key);
      const met = own.find(
        (item) =>
          item.part_key !== null &&
          !["locked", "unavailable"].includes(board.stateOf(item)),
      );
      const part = def.parts.find((p) => p.key === met?.part_key);
      const project = def.projects.find((p) => p.key === part?.projectKey);
      const phase = def.phases.find((p) => p.key === pattern.phaseKey)!;
      return {
        ...pattern,
        phaseLocked:
          phase.key !== def.phases[0]!.key &&
          !progress.startedPhases.has(phase.key),
        opensAtDay: phase.fromDay,
        ...found.get(pattern.key)!,
        metIn:
          part && project
            ? { projectName: project.name, partName: part.name, job: part.job }
            : null,
        practise: own.map((item) => ({
          assignmentId: item.assignment_id,
          title: item.title,
          state: board.stateOf(item),
        })),
      };
    }),
  };
}

export function presentAssignment(
  board: Board,
  input: {
    slug: string;
    assignmentId: string;
    mockStarts: MeInput["mockStarts"];
    now: Date;
    /** The course's published lessons, by id. */
    lessons: ReadonlyMap<string, { title: string }>;
  },
): NonNullable<AssignmentChallengeResponse["challenge"]> | null {
  const { def, progress } = board;
  const item = board.items.get(input.assignmentId);
  if (!item) return null;
  const { dayNumber, days } = dayCount(def, progress.enrolments, board.today);
  const entry = def.dayPlan.find((d) => d.day === item.day);
  const project = def.phases.find((p) => p.key === item.phase_key)!.projectKey;
  const linked = (other: Item | undefined) =>
    other
      ? {
          assignmentId: other.assignment_id,
          open: board.open.get(other.assignment_id)!.open,
          passed: progress.passed.has(other.assignment_id),
        }
      : null;
  const state = progress.states.get(item.assignment_id);
  const revealed =
    hidesPattern(progress, item) && !patternSecret(progress, item);
  const pick = progress.picks.find(
    (p) => p.assignment_id === item.assignment_id,
  );
  const reveal =
    revealed && def.patterns.find((p) => p.key === item.pattern_key);
  const picked = def.patterns.find((p) => p.key === pick?.picked_key);
  return {
    slug: input.slug,
    title: def.title,
    day: item.day,
    dayNumber,
    days,
    dayKind: entry?.kind ?? null,
    ...partPlace(board, item),
    projectName: def.projects.find((p) => p.key === project)!.name,
    parts: partViews(board)
      .filter(
        (view) =>
          def.parts.find((p) => p.key === view.key)!.projectKey === project,
      )
      .map((view) => ({
        name: view.name,
        job: view.job,
        state: view.state,
        current: view.key === item.part_key,
      })),
    item: board.view(item),
    partOne: linked(board.items.get(item.part_one_assignment_id ?? "")),
    partTwo: linked(
      progress.items.find(
        (i) => i.part_one_assignment_id === item.assignment_id,
      ),
    ),
    revealedPattern: reveal
      ? { key: reveal.key, name: reveal.name, whenToUse: reveal.whenToUse }
      : null,
    pickWasRight: revealed ? (pick?.correct ?? null) : null,
    pick: picked ? { key: picked.key, name: picked.name } : null,
    mockEndsAt:
      input.mockStarts
        .find((m) => entry?.kind === "mock" && m.day === entry.day)
        ?.ends_at.toISOString() ?? null,
    serverNow: input.now.toISOString(),
    solutionViewed: Boolean(
      state?.solutionViewedAt &&
      (!state.firstPassedAt || state.solutionViewedAt < state.firstPassedAt),
    ),
    ideaLesson: ideaLesson(board, item, input.lessons),
  };
}

/**
 * The first lesson that openly teaches the problem's pattern. Null while the
 * pattern is hidden from this learner: the lesson's title would name it.
 */
function ideaLesson(
  board: Board,
  item: Item,
  lessons: ReadonlyMap<string, { title: string }>,
) {
  const { def, progress } = board;
  const pattern = board.patternOf(item);
  if (!pattern) return null;
  const days = new Set(
    progress.items
      .filter(
        (other) =>
          other.pattern_key === pattern.key && !hidesPattern(progress, other),
      )
      .map((other) => other.day),
  );
  const lessonId = def.dayPlan
    .toSorted((a, b) => a.day - b.day)
    .find((entry) => entry.kind === "learn" && days.has(entry.day))?.lessonId;
  const lesson = lessonId && lessons.get(lessonId);
  return lesson ? { lessonId, title: lesson.title } : null;
}

/** The course before Day 1 as the first stage; `open`: may be opened now. */
export function presentBasics(
  def: ChallengeDefinition,
  prerequisite: Prerequisite | null,
  open: boolean,
): ChallengeBasicsResponse {
  const wanted = def.prerequisite;
  if (!wanted || !prerequisite?.course)
    return {
      course: null,
      open: false,
      passed: 0,
      total: 0,
      days: prerequisite?.state.days ?? 0,
      groups: [],
    };
  const { course, state, lessons, questions, checks } = prerequisite;
  const known = new Map(wanted.questions.map((q) => [q.assignmentId, q]));
  const inCheck = new Set(
    checks
      .find((check) => check.finished_at === null)
      ?.questions.map((question) => question.assignmentId),
  );
  const question = (row: (typeof questions)[number]) => {
    const extra = known.get(row.assignment_id);
    const held = inCheck.has(row.assignment_id);
    return {
      assignmentId: row.assignment_id,
      title: row.title,
      difficulty: row.difficulty as CodingDifficulty,
      kind: row.kind as CodingExerciseKind,
      estimatedMinutes: row.estimated_minutes,
      passed: row.first_passed_at !== null,
      homework: extra?.homework ?? false,
      inQuickCheck: held,
      idea: held ? null : (extra?.idea ?? null),
      answerAt: held ? null : (extra?.answerAt ?? null),
    };
  };
  const place = new Map(wanted.questions.map((q, i) => [q.assignmentId, i]));
  return {
    course: { id: course.id, slug: course.slug, title: course.title },
    open,
    passed: state.passed,
    total: state.total,
    days: state.days,
    groups: wanted.groups.map((group) => {
      const own = wanted.dayPlan
        .filter((entry) => entry.groupKey === group.key)
        .flatMap(({ day, lessonId }) => {
          const lesson = lessons.get(lessonId);
          return lesson
            ? [
                {
                  day,
                  lessonId,
                  title: lesson.title,
                  // The file's order, then any it does not mention.
                  questions: questions
                    .filter((row) => row.lesson_id === lessonId)
                    .toSorted(
                      (a, b) =>
                        (place.get(a.assignment_id) ?? Infinity) -
                          (place.get(b.assignment_id) ?? Infinity) || 0,
                    )
                    .map(question),
                },
              ]
            : [];
        });
      const all = own.flatMap((lesson) => lesson.questions);
      return {
        key: group.key,
        name: group.name,
        icon: group.icon ?? null,
        passed: all.filter((entry) => entry.passed).length,
        total: all.length,
        lessons: own,
      };
    }),
  };
}

export function presentOverview(input: {
  id: string;
  slug: string;
  def: ChallengeDefinition;
  course: { id: string; slug: string; title: string };
  prerequisiteCourse: { title: string; slug: string } | null;
}): ChallengeOverviewResponse {
  const { def, prerequisiteCourse } = input;
  return {
    id: input.id,
    slug: input.slug,
    title: def.title,
    intro: def.intro,
    whyPatterns: def.whyPatterns,
    howADay: def.howADay,
    course: {
      id: input.course.id,
      slug: input.course.slug,
      title: input.course.title,
    },
    prerequisite:
      def.prerequisite && prerequisiteCourse
        ? {
            courseTitle: prerequisiteCourse.title,
            courseSlug: prerequisiteCourse.slug,
            minPassedPercent: def.prerequisite.minPassedPercent,
          }
        : null,
    phases: def.phases.map((phase) => phaseView(def, phase)),
    patterns: def.patterns.map((p) => ({
      key: p.key,
      phaseKey: p.phaseKey,
      name: p.name,
      picture: p.picture ?? null,
      group: p.group,
      realWork: p.realWork,
    })),
    parts: def.parts.map((part) => ({
      phaseKey: def.phases.find((p) => p.projectKey === part.projectKey)!.key,
      name: part.name,
      job: part.job,
    })),
  };
}

export function presentCourseLink(
  slug: string,
  def: ChallengeDefinition,
  enrolments: LearnerProgress["enrolments"],
  today: string,
): NonNullable<CourseChallengeResponse["challenge"]> {
  const { started, dayNumber, days } = dayCount(def, enrolments, today);
  return { slug, title: def.title, started, dayNumber, days };
}

/* -------------------------------------------- reads for later features */

export function presentDayStatus(
  board: Board,
  input: {
    timeZone: string;
    learning: ReadonlyMap<string, LearningDay>;
    /** When our server first confirmed each pass, where that was noted. */
    confirmedAt: ReadonlyMap<string, Date>;
  },
) {
  const done = doneDays(board.progress);
  return board.def.dayPlan
    .toSorted((a, b) => a.day - b.day)
    .flatMap(({ day }) => {
      const date = dateOfDay(board, day);
      if (date === null) return [];
      const inTime = board.progress.items
        .filter(
          (i) =>
            i.day === day &&
            i.part_one_assignment_id === null &&
            !board.unavailable.has(i.assignment_id),
        )
        .every((i) => {
          const at =
            input.confirmedAt.get(i.assignment_id) ??
            board.progress.states.get(i.assignment_id)?.firstPassedAt;
          return at !== undefined && at !== null
            ? localDate(at, input.timeZone) <= date
            : false;
        });
      return [
        {
          day,
          date,
          done: done.has(day),
          onTime: done.has(day) && inTime,
          goalMet: input.learning.get(date)?.goalMet ?? false,
        },
      ];
    });
}

export function presentPatternsFound(board: Board) {
  const tiles = patternTiles(board);
  const phaseOf = new Map(board.def.patterns.map((p) => [p.key, p.phaseKey]));
  return {
    found: tiles.filter((t) => t.found).length,
    total: tiles.length,
    byPhase: countedPhases(board).map((phase) => {
      const own = tiles.filter((t) => phaseOf.get(t.key) === phase.key);
      return {
        phaseKey: phase.key,
        found: own.filter((t) => t.found).length,
        total: own.length,
      };
    }),
  };
}

export function presentContext(
  board: Board,
  assignmentId: string,
  streak: number,
) {
  const item = board.items.get(assignmentId);
  if (!item) return null;
  const { def, progress } = board;
  const { dayNumber, days } = dayCount(def, progress.enrolments, board.today);
  const done = doneDays(board.progress);
  return {
    title: def.title,
    dayNumber,
    days,
    patternName: board.patternOf(item)?.name ?? null,
    partName: partPlace(board, item).partName,
    streak,
    plate: Array.from({ length: days }, (_, i) => {
      const day = i + 1;
      // The day's first solved problem whose pattern may be named.
      const solved = progress.items
        .filter((x) => x.day === day && progress.confirmed.has(x.assignment_id))
        .toSorted(byPlan)
        .map(board.patternOf)
        .find((pattern) => pattern !== null);
      return { day, done: done.has(day), patternName: solved?.name ?? null };
    }),
  };
}
