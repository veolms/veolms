import type {
  CourseValidationIssue,
  CourseValidationResponse,
} from "@veolms/contracts";
import type { CurriculumSectionItem } from "../course-editor/curriculumItems";

/**
 * The server's curriculum problems, one per "thing to fix" in the Curriculum
 * count. An issue with an id is the curriculum's by nature; one without
 * ("Course must contain at least one lesson.") is told by its message,
 * which is also in the curriculum area's own list.
 */
export function curriculumIssuesOf(
  validation: CourseValidationResponse | undefined,
): CourseValidationIssue[] {
  if (!validation) return [];
  const areaMessages = new Set(validation.sections.curriculum.errors);
  return validation.errors.filter(
    (issue) =>
      issue.sectionId || issue.lessonId || areaMessages.has(issue.message),
  );
}

/** Where an issue can be jumped to. */
export function issueTarget(
  issue: CourseValidationIssue,
): { sectionId?: string; lessonId?: string } | null {
  if (!issue.sectionId && !issue.lessonId) return null;
  return { sectionId: issue.sectionId, lessonId: issue.lessonId };
}

export interface CurriculumIssueMarks {
  /** Messages about the section itself (it has no lessons). */
  bySection: ReadonlyMap<string, readonly string[]>;
  /** Messages about one lesson. */
  byLesson: ReadonlyMap<string, readonly string[]>;
  /** How many of a section's lessons have a problem. */
  lessonCountBySection: ReadonlyMap<string, number>;
}

export const NO_ISSUE_MARKS: CurriculumIssueMarks = {
  bySection: new Map(),
  byLesson: new Map(),
  lessonCountBySection: new Map(),
};

function push(map: Map<string, string[]>, id: string, message: string) {
  const list = map.get(id);
  if (list) list.push(message);
  else map.set(id, [message]);
}

export function issueMarksOf(
  issues: readonly CourseValidationIssue[],
): CurriculumIssueMarks {
  const bySection = new Map<string, string[]>();
  const byLesson = new Map<string, string[]>();
  const lessonCountBySection = new Map<string, number>();
  for (const issue of issues) {
    if (issue.lessonId) {
      push(byLesson, issue.lessonId, issue.message);
      if (issue.sectionId) {
        lessonCountBySection.set(
          issue.sectionId,
          (lessonCountBySection.get(issue.sectionId) ?? 0) + 1,
        );
      }
    } else if (issue.sectionId) {
      push(bySection, issue.sectionId, issue.message);
    }
  }
  return { bySection, byLesson, lessonCountBySection };
}

/** "Section 2, lesson 5", from the list as the author sees it. */
export function issueWhere(
  issue: CourseValidationIssue,
  sections: readonly CurriculumSectionItem[],
): string | null {
  // The lesson's own section first: a moved lesson's issue may still name
  // the section it left.
  const byLesson = issue.lessonId
    ? sections.findIndex((section) =>
        section.lessons.some((lesson) => lesson.id === issue.lessonId),
      )
    : -1;
  const sectionIndex =
    byLesson >= 0
      ? byLesson
      : sections.findIndex((section) => section.id === issue.sectionId);
  if (sectionIndex < 0) return null;
  const where = `Section ${sectionIndex + 1}`;
  if (!issue.lessonId) return where;
  const lessonIndex = sections[sectionIndex]!.lessons.findIndex(
    (lesson) => lesson.id === issue.lessonId,
  );
  return lessonIndex < 0 ? where : `${where}, lesson ${lessonIndex + 1}`;
}

const HOVER_LINES = 5;

/** The words for a hover: a line per issue (the first few), with where. */
export function issuesHoverText(
  issues: readonly CourseValidationIssue[],
  sections: readonly CurriculumSectionItem[],
): string {
  const lines = issues.slice(0, HOVER_LINES).map((issue) => {
    const where = issueWhere(issue, sections);
    return where ? `${where}: ${issue.message}` : issue.message;
  });
  if (issues.length > HOVER_LINES) {
    lines.push(`and ${issues.length - HOVER_LINES} more`);
  }
  return lines.join("\n");
}
