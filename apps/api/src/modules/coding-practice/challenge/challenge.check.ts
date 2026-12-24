import crypto from "node:crypto";
import type {
  ChallengeDefinition,
  ChallengeImportMessage,
  ChallengeImportReport,
  ChallengeItem,
  ChallengePatternCheck,
  CodingExerciseKind,
} from "@veolms/contracts";

/** What the course holds, for checking a challenge file against it. */
export type CourseFacts = {
  courseId: string;
  prerequisiteCourseExists: boolean;
  lessons: Map<string, { title: string }>;
  /** The course's labs by assignment id. */
  assignments: Map<
    string,
    {
      lessonId: string;
      title: string;
      kind: CodingExerciseKind;
      status: "draft" | "published";
      entryFile: string | null;
      entryName: string | null;
      hasTests: boolean;
      hasGeneratedCases: boolean;
      /** Statement, hints, editorial, test names and the files learners see. */
      texts: string[];
    }
  >;
};

const phaseIndexOfDay = (def: ChallengeDefinition, day: number) =>
  def.phases.findIndex((phase) => day >= phase.fromDay && day <= phase.toDay);

/**
 * The choices for a hidden problem that names none: the right pattern and up
 * to 5 of the earlier ones, others for each problem but the same on every
 * import, in the file's order so that the place of the right one gives
 * nothing away.
 */
export function defaultPickOptions(
  def: ChallengeDefinition,
  item: ChallengeItem | ChallengePatternCheck,
): string[] {
  const phase =
    "day" in item
      ? phaseIndexOfDay(def, item.day)
      : def.phases.findIndex((p) => p.key === item.phaseKey);
  // A pattern check opens after its whole phase, so all of it is earlier.
  const before = "day" in item ? item.day : (def.phases[phase]?.toDay ?? 0) + 1;
  const known = new Set(def.patterns.map((pattern) => pattern.key));
  const chosen = new Set([item.patternKey]);
  /** A fixed shuffle of the keys, its own for this problem. */
  const shuffled = (keys: Iterable<string>) => {
    const rank = (key: string) =>
      crypto
        .createHash("sha256")
        .update(`${item.assignmentId}:${key}`)
        .digest("hex");
    return [...keys].sort((a, b) => rank(a).localeCompare(rank(b)));
  };
  const earlier = def.items
    .filter((other) => other.day < before && known.has(other.patternKey))
    .map((other) => other.patternKey);
  for (const key of shuffled(new Set(earlier))) {
    if (chosen.size === 6) break;
    chosen.add(key);
  }
  const reached = new Set(def.phases.slice(0, phase + 1).map((p) => p.key));
  for (const key of shuffled(
    def.patterns.filter((p) => reached.has(p.phaseKey)).map((p) => p.key),
  )) {
    if (chosen.size >= 3) break;
    chosen.add(key);
  }
  return def.patterns.map((p) => p.key).filter((key) => chosen.has(key));
}

const words = (text: string) =>
  text.toLowerCase().replace(/[\p{Pd}\s]+/gu, " ");

/** Whole words, any case, with or without a plural s. */
function mentions(text: string, name: string) {
  const stem = words(name)
    .trim()
    .replace(/s$/, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${stem}s?(?![\\p{L}\\p{N}])`, "u").test(
    words(text),
  );
}

/** Every mistake in a challenge file, and what staff should look at again. */
export function checkChallengeDefinition(
  def: ChallengeDefinition,
  facts: CourseFacts,
): ChallengeImportReport {
  const errors: ChallengeImportMessage[] = [];
  const warnings: ChallengeImportMessage[] = [];
  const error = (path: string, message: string) =>
    errors.push({ path, message });
  const warn = (path: string, message: string) =>
    warnings.push({ path, message });

  for (const list of ["phases", "projects", "patterns", "parts"] as const) {
    const seen = new Set<string>();
    def[list].forEach(({ key }, i) => {
      if (seen.has(key)) {
        error(
          `/${list}/${i}/key`,
          `The key "${key}" is used twice. Give each one its own key.`,
        );
      }
      seen.add(key);
    });
  }

  const projects = new Set(def.projects.map((project) => project.key));
  const patterns = new Map(def.patterns.map((p) => [p.key, p]));
  const parts = new Map(def.parts.map((part) => [part.key, part]));
  const phaseIndex = (key: string) =>
    def.phases.findIndex((phase) => phase.key === key);
  const noProject = (path: string, key: string) => {
    if (!projects.has(key)) {
      error(
        path,
        `There is no project "${key}". Add it to projects or use another key.`,
      );
    }
  };
  const noPhase = (path: string, key: string) => {
    if (phaseIndex(key) < 0) {
      error(
        path,
        `There is no phase "${key}". Add it to phases or use another key.`,
      );
    }
  };
  const noPattern = (path: string, key: string) =>
    error(
      path,
      `There is no pattern "${key}". Add it to patterns or use another key.`,
    );

  def.phases.forEach((phase, i) => {
    const path = `/phases/${i}`;
    const start = (def.phases[i - 1]?.toDay ?? 0) + 1;
    if (phase.fromDay !== start) {
      error(
        `${path}/fromDay`,
        `This phase must start on day ${start}. Phases follow each other with no gap and no overlap.`,
      );
    }
    if (phase.toDay < phase.fromDay) {
      error(
        `${path}/toDay`,
        "The last day is before the first day. Fix the two numbers.",
      );
    }
    noProject(`${path}/projectKey`, phase.projectKey);
    if (i === 0) return;
    if (!phase.unlock) {
      error(
        path,
        "This phase has no unlock rule. Add unlock with minPatternsFound.",
      );
      return;
    }
    const earlier = def.patterns.filter((pattern) => {
      const from = phaseIndex(pattern.phaseKey);
      return from >= 0 && from < i;
    }).length;
    if (phase.unlock.minPatternsFound > earlier) {
      error(
        `${path}/unlock/minPatternsFound`,
        `This asks for ${phase.unlock.minPatternsFound} patterns, but earlier phases have only ${earlier}. Lower the number.`,
      );
    }
  });
  def.patterns.forEach((pattern, i) =>
    noPhase(`/patterns/${i}/phaseKey`, pattern.phaseKey),
  );
  def.parts.forEach((part, i) => {
    const path = `/parts/${i}/projectKey`;
    noProject(path, part.projectKey);
    if (
      projects.has(part.projectKey) &&
      !def.phases.some((phase) => phase.projectKey === part.projectKey)
    ) {
      error(
        path,
        `The part "${part.name}" is of a project that no phase builds. Give a phase that project, or move the part.`,
      );
    }
  });

  const days = new Map<number, ChallengeDefinition["dayPlan"][number]>();
  const lessonDays = new Map<string, number>();
  def.dayPlan.forEach((entry, i) => {
    const path = `/dayPlan/${i}`;
    if (days.has(entry.day)) {
      error(`${path}/day`, `Day ${entry.day} is listed twice. Keep one.`);
    } else {
      days.set(entry.day, entry);
    }
    if (phaseIndexOfDay(def, entry.day) < 0) {
      error(
        `${path}/day`,
        `Day ${entry.day} is not in any phase. Change the day or the phase's days.`,
      );
    }
    if (!facts.lessons.has(entry.lessonId)) {
      error(
        `${path}/lessonId`,
        "This lesson is not in the course. Use a lesson from this course.",
      );
    }
    const other = lessonDays.get(entry.lessonId);
    if (other === undefined) {
      lessonDays.set(entry.lessonId, entry.day);
    } else {
      error(
        `${path}/lessonId`,
        `Day ${other} already uses this lesson. Give each day its own lesson.`,
      );
    }
    if (entry.kind === "mock" && entry.minutes === undefined) {
      error(path, "A mock day needs a time limit. Add minutes.");
    }
  });
  const lastDay = Math.max(...def.phases.map((phase) => phase.toDay));
  for (let day = 1; day <= lastDay; day += 1) {
    if (!days.has(day)) {
      error("/dayPlan", `Day ${day} is missing. Add it to the day plan.`);
    }
  }

  const listed = new Set<string>();
  /** Hidden problems our server grades: the only ones that can be a find. */
  const findable: { patternKey: string; phase: number }[] = [];

  /** What items and pattern checks share. */
  const checkLab = (
    path: string,
    entry: ChallengeItem | ChallengePatternCheck,
    phase: number,
    hidden: boolean,
  ) => {
    const { assignmentId, patternKey, pickOptions } = entry;
    // A Part 2 is its Part 1's problem: no pick of its own, and its words
    // must keep a hidden Part 1's pattern too.
    const partOneId =
      "partOneAssignmentId" in entry ? entry.partOneAssignmentId : undefined;
    const secret =
      hidden ||
      def.items.some(
        (other) => other.assignmentId === partOneId && other.hidePattern,
      );
    const part =
      "partKey" in entry && entry.partKey !== undefined
        ? parts.get(entry.partKey)
        : undefined;
    if (listed.has(assignmentId)) {
      error(`${path}/assignmentId`, "This lab is listed twice. Keep it once.");
    }
    listed.add(assignmentId);

    const pattern = patterns.get(patternKey);
    if (!pattern) {
      noPattern(`${path}/patternKey`, patternKey);
    } else {
      const from = phaseIndex(pattern.phaseKey);
      if (phase >= 0 && from > phase) {
        error(
          `${path}/patternKey`,
          `The pattern "${pattern.name}" belongs to a later phase. Use a pattern from this phase or an earlier one.`,
        );
      } else if (!hidden && from >= 0 && from < phase) {
        error(
          `${path}/patternKey`,
          `The pattern "${pattern.name}" belongs to an earlier phase. Use a pattern from this phase, or hide it.`,
        );
      }
    }

    if (pickOptions) {
      if (!pickOptions.includes(patternKey)) {
        error(
          `${path}/pickOptions`,
          `The choices leave out the right pattern. Add "${patternKey}".`,
        );
      }
      if (new Set(pickOptions).size < pickOptions.length) {
        error(
          `${path}/pickOptions`,
          "A choice is listed twice. Remove the repeat.",
        );
      }
      pickOptions.forEach((key, i) => {
        if (!patterns.has(key)) noPattern(`${path}/pickOptions/${i}`, key);
      });
    }

    const lab = facts.assignments.get(assignmentId);
    if (!lab) {
      error(
        `${path}/assignmentId`,
        "This lab is not in the course. Use a lab from this course.",
      );
      return undefined;
    }
    if (lab.status === "draft") {
      warn(
        `${path}/assignmentId`,
        `"${lab.title}" is a draft. Publish it before learners reach it.`,
      );
    }
    const browserOnly = lab.kind === "web" || lab.kind === "react";
    if (browserOnly) {
      warn(
        `${path}/assignmentId`,
        `"${lab.title}" is a web or React lab, so our server does not check it.`,
      );
    } else if (!lab.hasTests) {
      warn(
        `${path}/assignmentId`,
        `"${lab.title}" has no tests, so our server cannot check it. Add tests.`,
      );
    }
    if (hidden && partOneId === undefined && !browserOnly && lab.hasTests)
      findable.push({ patternKey, phase });
    if (secret) {
      // All of it shows before the pick.
      const texts = [
        lab.title,
        facts.lessons.get(lab.lessonId)?.title ?? "",
        part?.name ?? "",
        part?.job ?? "",
        ("line" in entry && entry.line) || "",
        ...lab.texts,
      ];
      const named = def.patterns.filter(({ name }) =>
        texts.some((text) => mentions(text, name)),
      );
      if (named.length > 0) {
        warn(
          path,
          `"${lab.title}" hides its pattern, but words the learner can read name one: ${named.map((p) => p.name).join(", ")}. Reword its title, lesson or part name, line, statement, hints, editorial, test names or files.`,
        );
      }
    }
    return lab;
  };

  const slots = new Set<string>();
  const partOnes = new Set<string>();
  def.items.forEach((item, i) => {
    const path = `/items/${i}`;
    const entry = days.get(item.day);
    const phase = phaseIndexOfDay(def, item.day);
    if (!entry) {
      error(
        `${path}/day`,
        `Day ${item.day} is not in the day plan. Add it or change the day.`,
      );
    }
    const slot = `${item.day}/${item.position}`;
    if (slots.has(slot)) {
      error(
        `${path}/position`,
        `Day ${item.day} already has a lab at position ${item.position}. Give this one another number.`,
      );
    }
    slots.add(slot);
    if (entry?.kind === "mock" && !item.hidePattern) {
      error(
        `${path}/hidePattern`,
        "Labs on a mock day must hide their pattern. Set hidePattern to true.",
      );
    }

    const lab = checkLab(path, item, phase, item.hidePattern);
    if (lab && entry && lab.lessonId !== entry.lessonId) {
      error(
        `${path}/assignmentId`,
        `"${lab.title}" is not in day ${item.day}'s lesson. Move the lab to that lesson or change the day.`,
      );
    }

    if (item.partKey !== undefined) {
      const part = parts.get(item.partKey);
      if (!part) {
        error(
          `${path}/partKey`,
          `There is no part "${item.partKey}". Add it to parts or use another key.`,
        );
      } else if (
        phase >= 0 &&
        part.projectKey !== def.phases[phase]?.projectKey
      ) {
        error(
          `${path}/partKey`,
          `The part "${part.name}" belongs to another phase's project. Use a part of this phase's project.`,
        );
      }
    }

    const partOneId = item.partOneAssignmentId;
    if (partOneId === undefined) return;
    const at = `${path}/partOneAssignmentId`;
    const partOne = def.items.find((other) => other.assignmentId === partOneId);
    if (
      !partOne ||
      partOne.day !== item.day ||
      partOne.position >= item.position
    ) {
      error(
        at,
        "Part 1 must be a lab on the same day, at an earlier position. Check the id and the positions.",
      );
    } else if (partOne.partOneAssignmentId !== undefined) {
      error(at, "Part 1 is itself a Part 2. Point at the first lab.");
    }
    if (partOnes.has(partOneId)) {
      error(at, "Another lab is already the Part 2 of this one. Keep one.");
    }
    partOnes.add(partOneId);
    if (!lab) return;
    const first = facts.assignments.get(partOneId);
    if (lab.kind !== "function") {
      error(
        at,
        `A Part 2 must be a function lab, and "${lab.title}" is not one.`,
      );
    } else if (
      first &&
      (first.entryFile !== lab.entryFile || first.entryName !== lab.entryName)
    ) {
      error(
        at,
        "Part 2 must use the same file name and function name as Part 1. Rename them to match.",
      );
    }
    if (!lab.hasGeneratedCases) {
      warn(at, `"${lab.title}" has no big generated test. Add one.`);
    }
  });

  const dayLessons = new Set(def.dayPlan.map((entry) => entry.lessonId));
  def.patternChecks.forEach((check, i) => {
    const path = `/patternChecks/${i}`;
    noPhase(`${path}/phaseKey`, check.phaseKey);
    const lab = checkLab(path, check, phaseIndex(check.phaseKey), true);
    if (lab && dayLessons.has(lab.lessonId)) {
      error(
        `${path}/assignmentId`,
        `"${lab.title}" is in a day's lesson. Move it to a lesson that no day uses.`,
      );
    }
  });

  const { prerequisite } = def;
  if (prerequisite) {
    const at = "/prerequisite/courseId";
    if (prerequisite.courseId === facts.courseId) {
      error(
        at,
        "The prerequisite is this same course. Choose another course or remove it.",
      );
    } else if (!facts.prerequisiteCourseExists) {
      error(at, "The prerequisite course does not exist. Check the id.");
    }
  }

  const { solvesToFind } = def.settings;
  const count = (key: string, list: typeof findable) =>
    list.filter((lab) => lab.patternKey === key).length;
  def.patterns.forEach((pattern, i) => {
    const hidden = count(pattern.key, findable);
    if (hidden < solvesToFind) {
      warn(
        `/patterns/${i}`,
        `Nobody can find "${pattern.name}": it needs ${solvesToFind} problems that hide it and that our server checks, and has ${hidden}. Add more.`,
      );
    }
  });
  const needed = def.phases[1]?.unlock?.minPatternsFound;
  if (needed !== undefined) {
    const firstPhase = findable.filter((lab) => lab.phase === 0);
    // One problem of each pattern is lost to a wrong pick.
    const reachable = def.patterns.filter(
      (pattern) =>
        phaseIndex(pattern.phaseKey) === 0 &&
        count(pattern.key, firstPhase) > solvesToFind,
    ).length;
    if (reachable < needed + 2) {
      warn(
        "/phases/1/unlock/minPatternsFound",
        `A learner who picks wrong once per pattern can find only ${reachable} patterns in the first phase. This asks for ${needed}, so aim for at least ${needed + 2}. Add hidden problems or lower the number.`,
      );
    }
  }

  return { errors, warnings };
}
