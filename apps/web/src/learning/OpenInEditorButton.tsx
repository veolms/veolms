import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useHydrated } from "../courses/viewerCourseState";
import { buildEditorOpenLink, type EditorApp } from "../editor/editorLink";
import { useEmbedMode } from "../shell/embedMode";
import { LESSON_CARD_ACTION_CLASS } from "./lessonCardAction";
import { useLessonEditorTarget } from "./lessonEditorTarget";

const BUTTON_CLASS = `${LESSON_CARD_ACTION_CLASS} bg-[color-mix(in_srgb,var(--text)_10%,var(--canvas))] text-(--text-secondary) hover:bg-[color-mix(in_srgb,var(--text)_16%,var(--canvas))] hover:text-(--text) data-popup-open:bg-[color-mix(in_srgb,var(--text)_20%,var(--canvas))] data-popup-open:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)`;

const EDITORS: readonly { app: EditorApp; name: string }[] = [
  { app: "vscode", name: "VS Code" },
  { app: "antigravity", name: "Antigravity" },
];

/**
 * One row of the menu: a plain link the browser hands to the editor. Drawn
 * only while the menu is open, so reading the page's address here is safe.
 */
function EditorLink({
  app,
  name,
  kind,
  courseId,
  lessonId,
}: {
  app: EditorApp;
  name: string;
  kind: "notes" | "quiz";
  courseId: string;
  lessonId: string;
}) {
  const href = buildEditorOpenLink(app, window.location.origin, {
    courseId,
    lessonId,
    kind,
  });
  return (
    <DropdownMenuItem render={<a href={href} />}>
      <Code size={18} aria-hidden="true" />
      {`Open in ${name}`}
    </DropdownMenuItem>
  );
}

/**
 * "Open in VS Code" beside the open lesson's Notes and Quiz buttons: one
 * button, two choices (VS Code or Antigravity), each a link to the extension
 * that opens what the learner is looking at. `kind` is that: the quiz while
 * the quiz is open, otherwise the notes. Not drawn inside the editor's own
 * panel, or before the page has hydrated, or where the lesson's ids are not
 * known.
 */
export function OpenInEditorButton({
  kind,
  lessonTitle,
}: {
  kind: "notes" | "quiz";
  lessonTitle: string;
}) {
  const target = useLessonEditorTarget();
  const embedded = useEmbedMode();
  const hydrated = useHydrated();
  if (!target || embedded || !hydrated) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={BUTTON_CLASS}
        aria-label={`Open ${lessonTitle} in your editor`}
        title="Open in VS Code"
      >
        <Code size={18} weight="bold" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label={`Open ${lessonTitle} in your editor`}
        className="w-max min-w-44"
      >
        {EDITORS.map(({ app, name }) => (
          <EditorLink
            key={app}
            app={app}
            name={name}
            kind={kind}
            courseId={target.courseId}
            lessonId={target.lessonId}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
