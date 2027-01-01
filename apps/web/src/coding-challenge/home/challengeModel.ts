import type {
  ChallengeBasicsResponse,
  ChallengeIcon,
  ChallengeItemView,
  ChallengeMeResponse,
} from "@veolms/contracts";
import type { LessonFacts } from "../video/useLessonFacts";
import { sectionHue, type Hue } from "../shared/ChallengeIcon";
import { canOpen, isPassed, plural } from "../shared/challenge";

/**
 * The three stages as one list: the course before Day 1, then each phase.
 * The list, the Climb and the boxes all read this, so they always agree.
 */
export type RowState = "done" | "checking" | "now" | "open" | "locked";
export interface ListRow {
  id: string;
  kind: "problem" | "video";
  title: string;
  /** What is up next in it: the problem, or the day's next question. */
  next: string;
  facts: string[];
  state: RowState;
  /** "Part 2: Make it fast", under its own problem. */
  sub?: boolean;
}
export interface StageSection {
  id: string;
  name: string;
  icon: ChallengeIcon | null;
  /** The days after the last part: the end of the stage. */
  finish: boolean;
  hue: Hue;
  state: "done" | "now" | "open" | "locked";
  days: string;
  facts: string[];
  passed: number;
  total: number;
  groups: { heading: string | null; rows: ListRow[] }[];
}
export interface Stage {
  key: string;
  basics: boolean;
  tab: string;
  title: string;
  facts: string[];
  passed: number;
  total: number;
  done: boolean;
  closed: boolean;
  /** Closed, and the learner may start it now. */
  ready: boolean;
  sections: StageSection[];
}

export type BasicsLesson =
  ChallengeBasicsResponse["groups"][number]["lessons"][number];
export type Phase = ChallengeMeResponse["phases"][number];

export const basicsLessons = (basics: ChallengeBasicsResponse | undefined) =>
  (basics?.groups ?? []).flatMap((group) => group.lessons);

/** "Day 6", or "Day 4b" where two videos share a day. */
export function lessonDay(lesson: BasicsLesson, lessons: BasicsLesson[]) {
  const sameDay = lessons.filter((other) => other.day === lesson.day);
  return sameDay.length < 2
    ? `Day ${lesson.day}`
    : `Day ${lesson.day}${"abcdef"[sameDay.indexOf(lesson)] ?? ""}`;
}

/** The first video day with something left to solve. */
export const nextLesson = (lessons: BasicsLesson[]) =>
  lessons.find((lesson) => lesson.questions.some((q) => !q.passed));

const dayRange = (from: number, to: number) =>
  from === to ? `Day ${from}` : `Days ${from} to ${to}`;

export const minutes = (seconds: number) =>
  Math.max(1, Math.round(seconds / 60));

/** "16:03" */
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export const LEVELS = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
} as const;

/**
 * The day's problems that count; a "make it fast" is the same problem again,
 * and one staff took away is nobody's to solve.
 */
export const dayProblems = (me: ChallengeMeResponse, day: number | null) =>
  me.dayPlan
    .find((entry) => entry.day === day)
    ?.items.filter(
      (item) => !item.partOneAssignmentId && item.state !== "unavailable",
    ) ?? [];

function itemRow(item: ChallengeItemView, number: number, nowId?: string) {
  const state: RowState =
    item.state === "passed"
      ? "done"
      : isPassed(item)
        ? "checking"
        : item.assignmentId === nowId
          ? "now"
          : canOpen(item)
            ? "open"
            : "locked";
  const sub = Boolean(item.partOneAssignmentId);
  return {
    id: item.assignmentId,
    kind: "problem" as const,
    title: sub ? "Part 2: Make it fast" : `${number}. ${item.title}`,
    next: item.title,
    facts:
      item.state === "unavailable"
        ? ["Not available right now"]
        : [`${item.estimatedMinutes} min`, LEVELS[item.difficulty]],
    state,
    ...(sub && { sub }),
  };
}

function phaseStage(me: ChallengeMeResponse, phase: Phase, closed: boolean) {
  const nowDay = closed ? null : (me.upNext?.item.day ?? null);
  const nowId = closed ? undefined : me.upNext?.item.assignmentId;
  const sections = me.sections
    .filter((section) => section.phaseKey === phase.key)
    .map((section, index): StageSection => {
      const days = me.dayPlan.filter(
        (day) => day.day >= section.fromDay && day.day <= section.toDay,
      );
      const done = section.total > 0 && section.passed >= section.total;
      const now =
        nowDay !== null &&
        nowDay >= section.fromDay &&
        nowDay <= section.toDay &&
        !done;
      const range = dayRange(section.fromDay, section.toDay);
      return {
        id: section.part?.key ?? `days-${section.fromDay}`,
        name: section.part?.shortName ?? section.part?.name ?? "Finish",
        icon: section.part?.icon ?? null,
        finish: !section.part,
        hue: sectionHue(index),
        state: done
          ? "done"
          : now
            ? "now"
            : days.some((day) => day.items.some(canOpen))
              ? "open"
              : "locked",
        days: range,
        facts: [range, plural(section.total, "problem")],
        passed: section.passed,
        total: section.total,
        groups: days.map((day) => {
          let number = 0;
          return {
            heading: `Day ${day.day}`,
            rows: day.items.map((item) =>
              itemRow(
                item,
                item.partOneAssignmentId ? number : ++number,
                nowId,
              ),
            ),
          };
        }),
      };
    });
  const passed = sections.reduce((sum, section) => sum + section.passed, 0);
  const total = sections.reduce((sum, section) => sum + section.total, 0);
  const parts = sections.filter((section) => !section.finish).length;
  return {
    key: phase.key,
    basics: false,
    tab: `Days ${phase.fromDay}–${phase.toDay}`,
    title: phase.title,
    facts: [
      plural(phase.toDay - phase.fromDay + 1, "day"),
      ...(parts ? [plural(parts, "part")] : []),
      plural(total, "problem"),
    ],
    passed,
    total,
    done: total > 0 && passed >= total,
    closed,
    ready: closed && me.nextPhase?.key === phase.key && me.nextPhase.canStart,
    sections,
  } satisfies Stage;
}

function basicsStage(
  basics: ChallengeBasicsResponse,
  facts: ReadonlyMap<string, LessonFacts>,
  current: boolean,
): Stage {
  const lessons = basicsLessons(basics);
  const now = current ? nextLesson(lessons) : undefined;
  const sections = basics.groups.map((group, index): StageSection => {
    const done = group.total > 0 && group.passed >= group.total;
    const range = dayRange(
      group.lessons[0]?.day ?? 0,
      group.lessons.at(-1)?.day ?? 0,
    );
    return {
      id: group.key,
      name: group.name,
      icon: group.icon,
      finish: false,
      hue: sectionHue(index),
      state: done
        ? "done"
        : now && group.lessons.includes(now)
          ? "now"
          : "open",
      days: range,
      facts: [range, plural(group.lessons.length, "video")],
      passed: group.passed,
      total: group.total,
      groups: [
        {
          heading: null,
          rows: group.lessons.map((lesson): ListRow => {
            const all = lesson.questions.length;
            const solved = lesson.questions.filter((q) => q.passed).length;
            const length = facts.get(lesson.lessonId)?.durationSeconds;
            return {
              id: lesson.lessonId,
              kind: "video",
              title: `${lessonDay(lesson, lessons)}. ${lesson.title}`,
              next:
                lesson.questions.find((q) => !q.passed)?.title ?? lesson.title,
              facts: [
                ...(length ? [`${minutes(length)} min video`] : []),
                solved > 0 && solved < all
                  ? `${solved} of ${all} solved`
                  : plural(all, "question"),
              ],
              state:
                all > 0 && solved === all
                  ? "done"
                  : lesson === now
                    ? "now"
                    : "open",
            };
          }),
        },
      ],
    };
  });
  return {
    key: "basics",
    basics: true,
    tab: `${basics.days} Days`,
    title: basics.course?.title ?? `${basics.days} Days`,
    facts: [plural(lessons.length, "video"), plural(basics.total, "question")],
    passed: basics.passed,
    total: basics.total,
    done: basics.total > 0 && basics.passed >= basics.total,
    closed: false,
    ready: false,
    sections,
  };
}

export interface ChallengeModel {
  stages: Stage[];
  /** The stage the learner is in. */
  current: number;
}

export function challengeModel(
  me: ChallengeMeResponse,
  basics: ChallengeBasicsResponse | undefined,
  facts: ReadonlyMap<string, LessonFacts>,
): ChallengeModel {
  const waiting = Boolean(me.prerequisite && !me.prerequisite.met);
  const first = me.prerequisite && basics ? 1 : 0;
  const phases = me.phases.map((phase, index) =>
    phaseStage(me, phase, index === 0 ? waiting : !phase.started),
  );
  const nowDay = me.upNext?.item.day ?? null;
  const nowPhase = me.phases.findIndex(
    (phase) =>
      nowDay !== null && nowDay >= phase.fromDay && nowDay <= phase.toDay,
  );
  const lastStarted = me.phases.findLastIndex((phase) => phase.started);
  return {
    stages: [
      ...(first && basics ? [basicsStage(basics, facts, waiting)] : []),
      ...phases,
    ],
    current: waiting
      ? 0
      : first + Math.max(0, nowPhase < 0 ? lastStarted : nowPhase),
  };
}

/** The picture of the day the learner is on, or of the first. */
export function basicsPicture(
  basics: ChallengeBasicsResponse | undefined,
  facts: ReadonlyMap<string, LessonFacts>,
) {
  const lessons = basicsLessons(basics);
  const lesson = nextLesson(lessons) ?? lessons[0];
  return lesson && facts.get(lesson.lessonId)?.thumbnailUrl;
}

/** Where a row is: its stage and section. */
export function placeOf({ stages }: ChallengeModel, rowId: string | null) {
  if (!rowId) return null;
  for (const [stage, { sections }] of stages.entries())
    for (const section of sections)
      for (const group of section.groups)
        if (group.rows.some((row) => row.id === rowId))
          return { stage, sectionId: section.id };
  return null;
}
export const nowRow = ({ stages, current }: ChallengeModel) =>
  stages[current]?.sections
    .flatMap((section) => section.groups.flatMap((group) => group.rows))
    .find((row) => row.state === "now");
