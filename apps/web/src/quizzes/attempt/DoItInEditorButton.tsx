import type { ComponentProps } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useHydrated } from "../../courses/viewerCourseState";
import { EditorLogo } from "../../editor/EditorLogo";
import {
  buildEditorOpenLink,
  EDITORS,
  editorExtensionFor,
  extensionStoreLinks,
  type EditorApp,
  type EditorOpenTarget,
} from "../../editor/editorLink";
import { useLessonEditorTarget } from "../../learning/lessonEditorTarget";
import { cn } from "../../lib/utils";
import { useEmbedMode } from "../../shell/embedMode";

/** False inside the editor's own panel, before hydration, or with no lesson ids. */
export function useDoItInEditorAvailable(): boolean {
  const target = useLessonEditorTarget();
  const embedded = useEmbedMode();
  const hydrated = useHydrated();
  return Boolean(target) && !embedded && hydrated;
}

/**
 * The VS Code logo in the quiz bar (no words, the label says "Do it in VS Code"): the open lesson's quiz, opened in VS
 * Code or Antigravity through the extension. `onChosen` tells the bar, which
 * then shows the install line under itself.
 */
export function DoItInEditorButton({ onChosen }: { onChosen?: () => void }) {
  const target = useLessonEditorTarget();
  if (!useDoItInEditorAvailable() || !target) return null;
  return (
    <DoItInEditorMenu
      target={{ ...target, kind: "quiz" }}
      onChosen={onChosen}
    />
  );
}

/** The logo button and its menu, for whatever `target` names (the lab page's too). */
export function DoItInEditorMenu({
  target,
  onChosen,
  className,
  portalContainer,
}: {
  target: EditorOpenTarget;
  onChosen?: () => void;
  className?: string;
  /** Where the menu is drawn, for a page layered above the menus. */
  portalContainer?: ComponentProps<
    typeof DropdownMenuContent
  >["portalContainer"];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Do it in VS Code"
        title="Do it in VS Code"
        className={cn(
          "grid size-10 shrink-0 cursor-pointer place-items-center rounded-full transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) data-popup-open:bg-(--hover) active:scale-[0.96]",
          className,
        )}
      >
        <EditorLogo app="vscode" size={20} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label="Do it in VS Code"
        className="w-max min-w-44"
        portalContainer={portalContainer}
      >
        <EditorLinks target={target} onChosen={onChosen} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Open in" each editor, for this menu or another that is open. */
export function EditorLinks({
  target,
  onChosen,
}: {
  target: EditorOpenTarget;
  onChosen?: () => void;
}) {
  return EDITORS.map(({ app, name }) => (
    <EditorLink
      key={app}
      app={app}
      name={name}
      target={target}
      onChosen={onChosen}
    />
  ));
}

/** A row of the menu, drawn only while it is open, so the page address is readable. */
function EditorLink({
  app,
  name,
  target,
  onChosen,
}: {
  app: EditorApp;
  name: string;
  target: EditorOpenTarget;
  onChosen?: () => void;
}) {
  const href = buildEditorOpenLink(app, window.location.origin, target);
  return (
    <DropdownMenuItem render={<a href={href} />} onClick={onChosen}>
      <EditorLogo app={app} />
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
