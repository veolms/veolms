import type { ThingUses } from "@veolms/contracts";
import type { RenamePlaces } from "./types";

/** "1 note", "2 notes". */
export function countOf(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/** "a", "a and b", "a, b and c". */
function joinWithAnd(parts: readonly string[]) {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

type Counted = readonly [count: number, one: string, many?: string];

/** The counts above 0, in the order given: ["2 notes", "1 lesson"]. */
function counted(items: readonly Counted[]) {
  return items
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => countOf(count, one, many));
}

/** "2 notes and 1 lesson"; "" when every count is 0. */
function listOf(items: readonly Counted[]) {
  return joinWithAnd(counted(items));
}

/** "Its 1 question goes with it.", "Its 3 questions go with it." */
export function goesWithIt(count: number, one: string, many = `${one}s`) {
  return `Its ${countOf(count, one, many)} ${count === 1 ? "goes" : "go"} with it.`;
}

/** "37 learners have answered it.", "1 learner has answered it." */
function learnersLine(count: number, rest: string) {
  return `${countOf(count, "learner")} ${count === 1 ? "has" : "have"} ${rest}`;
}

/** A lab learners have work in: the server refuses to delete it. */
export function deleteIsRefused(kind: string, uses: ThingUses) {
  return kind === "lab" && uses.learnersWithWork > 0;
}

/**
 * The lines under the name in the delete question, saying what uses the
 * thing and what goes with it. Counts of 0 are left out.
 */
export function usesLines(kind: string, uses: ThingUses): string[] {
  const lines: string[] = [];
  const add = (line: string | false) => {
    if (line) lines.push(line);
  };
  switch (kind) {
    case "quiz": {
      const inside = listOf([
        [uses.notes, "note"],
        [uses.lessons, "lesson"],
      ]);
      add(inside !== "" && `It is in ${inside}.`);
      add(
        uses.learnersAnswered > 0 &&
          learnersLine(uses.learnersAnswered, "answered it."),
      );
      break;
    }
    case "lab": {
      const inside = listOf([
        [uses.lessons, "lesson"],
        [uses.notes, "note"],
      ]);
      add(inside !== "" && `It is in ${inside}.`);
      add(
        uses.learnersWithWork > 0 &&
          learnersLine(
            uses.learnersWithWork,
            "work in it, so it can't be deleted.",
          ),
      );
      break;
    }
    case "section": {
      add(uses.lessonsInside > 0 && goesWithIt(uses.lessonsInside, "lesson"));
      const held = listOf([
        [uses.quizzes, "quiz", "quizzes"],
        [uses.labs, "lab"],
        [uses.resources, "resource"],
      ]);
      // "It has" for its one lesson, "They have" for several.
      add(
        held !== "" &&
          `${uses.lessonsInside === 1 ? "It has" : "They have"} ${held}.`,
      );
      break;
    }
    case "lesson": {
      // Its notes are one or none, so they are named, not counted.
      const held = joinWithAnd([
        ...(uses.notes > 0 ? ["notes"] : []),
        ...counted([
          [uses.quizzes, "quiz", "quizzes"],
          [uses.labs, "lab"],
          [uses.resources, "resource"],
        ]),
      ]);
      add(held !== "" && `It has ${held}.`);
      add(
        uses.learnersStarted > 0 &&
          learnersLine(uses.learnersStarted, "started it."),
      );
      break;
    }
    case "quiz from this lesson":
    case "question":
      add(
        uses.learnersAnswered > 0 &&
          learnersLine(uses.learnersAnswered, "answered it."),
      );
      break;
  }
  return lines;
}

/** Places a renamed name shows in: "2 notes and 1 other lesson"; "". */
export function placesOf(places: RenamePlaces): string {
  return joinWithAnd([
    ...counted([
      [places.notes ?? 0, "note"],
      [places.otherLessons ?? 0, "other lesson"],
    ]),
  ]);
}

/**
 * One line of the Save question:
 * "'Arrays quiz' becomes 'Array basics'. It shows in 2 notes."
 * Unknown places: "… Couldn't check where it shows."
 */
export function renameLine(
  from: string,
  to: string,
  shownIn: RenamePlaces | null,
) {
  const becomes = `'${from}' becomes '${to}'.`;
  if (shownIn === null) return `${becomes} Couldn't check where it shows.`;
  return `${becomes} It shows in ${placesOf(shownIn)}.`;
}
