/** What a variable's name says about what goes in it. */
import type { WhatsAppVariableValue } from "@veolms/contracts";

/** `{{first_name}}` and its kind: filled in for each person. */
export const isNameVariable = (name: string) =>
  name === "first_name" || name === "name" || name === "full_name";

/** `{{1}}`: the name says nothing, so nothing is guessed. */
export const isNumberedVariable = (name: string) => /^\d+$/u.test(name);

export const isCourseNameVariable = (name: string) =>
  name === "course_name" || name === "course";

/** A course or its lessons: never a person's or the academy's name. */
export const takesOnlyWords = (name: string) =>
  isCourseNameVariable(name) || name === "lesson_count" || name === "lessons";

/** `course_name` as "Course name". */
export function plainName(name: string): string {
  const words = name.replace(/_+/gu, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

/** What a named variable starts with; a numbered one starts with nothing. */
export function defaultValue(name: string): WhatsAppVariableValue | undefined {
  if (isNumberedVariable(name)) return undefined;
  if (name === "full_name") return { source: "full_name", fallback: "there" };
  if (isNameVariable(name)) return { source: "first_name", fallback: "there" };
  if (name === "academy_name") return { source: "academy_name" };
  return { source: "text", value: "" };
}
