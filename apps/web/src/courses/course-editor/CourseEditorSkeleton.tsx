import { useLocation, useParams } from "react-router";
import "../../styles/features/course-wizard.css";
import "../../components/lesson-editor/lesson-editor.css";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import { COURSE_PARTS } from "../course-edit/courseParts";
import { parseWizardTab, type CourseWizardStepId } from "./wizardSteps";
import { CourseEditorStatusBarSpace } from "./CourseEditorStatusBarSpace";
import { CourseWizardSkeleton } from "./CourseWizardSkeleton";

/** A grey bar standing in for text while the page loads. */
const BAR = "rounded-md bg-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/**
 * The Edit Course page while its code loads (the app's route fallback),
 * drawn as its frame: the top bar, the list of parts on the left (one
 * button under the top bar below 1024 px), the part's header and its
 * sections in grey. Nothing in it can be used yet; the h1 names the page.
 */
export function CourseEditorSkeleton() {
  const { courseId, editTab } = useParams<{
    courseId?: string;
    editTab?: string;
  }>();
  const location = useLocation();
  const isEditing = Boolean(courseId || location?.pathname?.includes("/edit/"));
  const activeStep: CourseWizardStepId = parseWizardTab(editTab) || "basics";
  const part =
    COURSE_PARTS.find((entry) => entry.id === activeStep) ?? COURSE_PARTS[0];
  const heading = isEditing ? "Edit course" : "Create New Course";
  if (!part) return null;

  return (
    <div
      className="relative flex w-full flex-1 flex-col min-h-full p-0 text-(--text) box-border"
      data-course-wizard
      data-testid="course-editor-skeleton"
      aria-busy="true"
    >
      <CourseEditorStatusBarSpace />
      <div className="lesson-editor-depth le-scale flex min-h-0 min-w-0 flex-1 flex-col bg-(--main-surface) motion-safe:[&_div:empty]:animate-pulse">
        <h1 className="sr-only">{heading}</h1>
        {/* Top bar: "Courses", the title, the save state and Preview. */}
        <div
          className={`lesson-editor-chrome flex h-14 shrink-0 items-center gap-3 border-b bg-(--header) px-3 ${LESSON_EDITOR_HAIRLINE}`}
        >
          <div className={`h-5 w-5 shrink-0 sm:w-20 ${BAR}`} />
          <div className="flex min-w-0 flex-1 justify-center">
            <div className={`h-4 w-48 max-w-full ${BAR}`} />
          </div>
          <div className={`h-4 w-16 shrink-0 max-lg:hidden ${BAR}`} />
          <div className={`h-8 w-8 shrink-0 rounded-lg md:w-36 ${BAR}`} />
        </div>
        {/* Below 1024 px: the one button that opens the list of parts. */}
        <div
          className={`lesson-editor-chrome flex shrink-0 items-center gap-3 border-b bg-(--header) px-3 py-2 lg:hidden ${LESSON_EDITOR_HAIRLINE}`}
        >
          <div className="flex h-10 max-w-80 flex-1 items-center gap-2 rounded-lg bg-(--surface-strong) px-2.5 max-sm:min-h-11">
            <IconTile colour={part.colour} icon={part.icon} size="sm" />
            <span className="truncate text-sm font-semibold text-(--text)">
              {part.label}
            </span>
          </div>
        </div>
        <div
          className="lesson-editor-rail-grid min-h-0 flex-1"
          data-rail="open"
        >
          {/* From 1024 px: the list of parts. */}
          <div
            className={`lesson-editor-chrome hidden min-w-0 flex-col gap-0.5 border-r bg-(--header) p-2.5 lg:flex ${LESSON_EDITOR_HAIRLINE}`}
            aria-hidden="true"
          >
            <div className="mb-1.5 flex h-9 items-center px-2 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--muted)">
              {heading}
            </div>
            {COURSE_PARTS.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center gap-2.5 rounded-lg px-2 py-2 ${
                  entry.id === activeStep ? "bg-(--surface-strong)" : ""
                }`}
              >
                <IconTile colour={entry.colour} icon={entry.icon} size="md" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="truncate text-sm font-semibold text-(--text)">
                    {entry.label}
                  </span>
                  <span className={`block h-2.5 w-24 ${BAR}`} />
                </span>
              </div>
            ))}
          </div>
          <div className="flex min-h-0 min-w-0 flex-col">
            {/* The part's header: its tile, name and purpose. */}
            <div
              className={`flex min-h-19 shrink-0 items-center gap-3.5 border-b bg-(--main-surface) px-6 pt-4.5 pb-4 ${LESSON_EDITOR_HAIRLINE}`}
            >
              <IconTile colour={part.colour} icon={part.icon} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-lg leading-tight font-bold tracking-[-0.01em] text-(--text)">
                  {part.label}
                </p>
                <p className="m-0 mt-0.75 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-2)">
                  {part.purpose}
                </p>
              </div>
            </div>
            <div
              id="course-wizard-tab-panel"
              className="min-h-0 min-w-0 flex-1 overflow-y-auto"
            >
              <div className="px-4 py-5 sm:px-6 lg:px-8">
                <CourseWizardSkeleton activeStep={activeStep} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
