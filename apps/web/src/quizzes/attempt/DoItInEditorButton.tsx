import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useHydrated } from "../../courses/viewerCourseState";
import {
  buildEditorOpenLink,
  EDITORS,
  editorExtensionFor,
  extensionStoreLinks,
  type EditorApp,
} from "../../editor/editorLink";
import { useLessonEditorTarget } from "../../learning/lessonEditorTarget";
import { useEmbedMode } from "../../shell/embedMode";

/** False inside the editor's own panel, before hydration, or with no lesson ids. */
export function useDoItInEditorAvailable(): boolean {
  const target = useLessonEditorTarget();
  const embedded = useEmbedMode();
  const hydrated = useHydrated();
  return Boolean(target) && !embedded && hydrated;
}

/**
 * "Do it in VS Code" in the quiz bar: the open lesson's quiz, opened in VS
 * Code or Antigravity through the extension. `onChosen` tells the bar, which
 * then shows the install line under itself.
 */
export function DoItInEditorButton({ onChosen }: { onChosen?: () => void }) {
  const target = useLessonEditorTarget();
  if (!useDoItInEditorAvailable() || !target) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Do it in VS Code"
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem]! font-semibold! text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) data-popup-open:bg-(--hover) data-popup-open:text-(--text) active:scale-[0.98]"
      >
        <Code size={15} weight="bold" aria-hidden="true" />
        <span className="hidden min-[480px]:inline">Do it in VS Code</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label="Do it in VS Code"
        className="w-max min-w-44"
      >
        {EDITORS.map(({ app, name }) => (
          <EditorLink
            key={app}
            app={app}
            name={name}
            courseId={target.courseId}
            lessonId={target.lessonId}
            onChosen={onChosen}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A row of the menu, drawn only while it is open, so the page address is readable. */
function EditorLink({
  app,
  name,
  courseId,
  lessonId,
  onChosen,
}: {
  app: EditorApp;
  name: string;
  courseId: string;
  lessonId: string;
  onChosen?: () => void;
}) {
  const href = buildEditorOpenLink(app, window.location.origin, {
    courseId,
    lessonId,
    kind: "quiz",
  });
  return (
    <DropdownMenuItem render={<a href={href} />} onClick={onChosen}>
      <Code size={18} aria-hidden="true" />
      {`Open in ${name}`}
    </DropdownMenuItem>
  );
}

/**
 * Under the bar: where to get the extension, once a choice was made. The live
 * region stays mounted and empty until then, so the text is announced.
 */
export function DoItInEditorInstallLine({ shown }: { shown: boolean }) {
  const extension = editorExtensionFor(window.location.origin);
  const links = extensionStoreLinks(extension.id);
  const linkClass =
    "font-semibold text-(--accent-ink,var(--accent)) underline underline-offset-2";
  return (
    <p
      role="status"
      className={
        shown
          ? "px-3.5 pb-2 text-[0.8125rem] text-(--text-secondary) sm:px-6 lg:px-8"
          : "sr-only"
      }
    >
      {shown ? (
        <>
          {`Nothing opened? Install the ${extension.name} extension: `}
          <a
            href={links.marketplace}
            target="_blank"
            rel="noreferrer"
            className={linkClass}
          >
            VS Code Marketplace
          </a>
          {" · "}
          <a
            href={links.openVsx}
            target="_blank"
            rel="noreferrer"
            className={linkClass}
          >
            Open VSX
          </a>
        </>
      ) : null}
    </p>
  );
}
