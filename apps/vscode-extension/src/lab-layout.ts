import type { EditorOutline, EditorOutlineLab } from "@veolms/contracts";

/** The extension's own folder inside a lab folder: the one dot-leading name it writes. */
export const META_DIR = ".procodrr";

export type Lesson = EditorOutline["sections"][number]["lessons"][number];

/** a-z, 0-9 and dashes only, at most 40 characters, no dash at either end. */
export function folderName(text: string, fallback: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 40)
      .replace(/^-+|-+$/g, "") || fallback
  );
}

/** The course's folder: the outline's slug, its title when the slug leaves nothing. */
export const courseFolder = (course: { slug: string; title: string }): string =>
  folderName(course.slug, folderName(course.title, "course"));

/** `03-streams-pipes`: the lesson number, padded, then its title. */
export const lessonFolder = (lesson: { slug: string; title: string }): string =>
  `${folderName(lesson.slug, "lesson").padStart(2, "0")}-${folderName(lesson.title, "lesson")}`;

export interface LabLocation {
  assignmentId: string;
  segments: string[];
  lesson: Lesson;
  lab: EditorOutlineLab;
}

/** Every lab the learner can set up locally, by assignment id: function and node labs of unlocked lessons. */
export function labLocations(outline: EditorOutline): Map<string, LabLocation> {
  const found = new Map<string, LabLocation>();
  const course = courseFolder(outline.course);
  for (const section of outline.sections)
    for (const lesson of section.lessons) {
      if (lesson.locked) continue;
      const used = new Map<string, number>();
      for (const lab of lesson.labs ?? []) {
        if (lab.kind !== "function" && lab.kind !== "node") continue;
        const name = `lab-${folderName(lab.title, "lab")}`;
        const count = (used.get(name) ?? 0) + 1;
        used.set(name, count);
        found.set(lab.assignmentId, {
          assignmentId: lab.assignmentId,
          segments: [
            course,
            lessonFolder(lesson),
            count === 1 ? name : `${name}-${count}`,
          ],
          lesson,
          lab,
        });
      }
    }
  return found;
}
