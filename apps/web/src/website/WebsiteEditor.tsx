import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { StackIcon as Stack } from "@phosphor-icons/react/Stack";
import { PaletteIcon as Palette } from "@phosphor-icons/react/Palette";
import { useQueryClient } from "@tanstack/react-query";
import {
  DEFAULT_SITE_LOOK,
  SITE_THEMES,
  type SiteLook,
  type SitePageResponse,
} from "@veolms/contracts";
import { presetSection, type SitePreset } from "@veolms/site-render";
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../components/Button";
import { MOBILE_NAV_KEEP_ATTRIBUTE } from "../shell/academyShellConstants";
import "./editor/siteEditor.css";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import { useAcademyBrand } from "../services/academy";
import {
  useSaveWebsiteLook,
  useUndoWebsiteLook,
  useWebsiteCourseCards,
  useWebsiteOverview,
  useWebsitePage,
  websiteKeys,
} from "../services/website";
import {
  EditorCanvas,
  type EditorDevice,
  type EditorZoom,
  type SectionAction,
} from "./editor/EditorCanvas";
import { indexForDrop } from "./editor/listDrag";
import {
  SECTION_CLIPBOARD_KEY,
  sectionFromClipboard,
} from "./editor/sectionClipboard";
import { EditorInspector } from "./editor/EditorInspector";
import { EditorSidePanel, type SidePanelTab } from "./editor/EditorSidePanel";
import { canAddSection } from "./editor/pageDocument";
import { SECTION_CATALOG } from "./editor/sectionCatalog";
import { saveStateLabel, useWebsiteEditor } from "./editor/useWebsiteEditor";
import {
  WebsiteEditorBar,
  type WebsiteEditorBarState,
} from "./WebsiteEditorBar";
import { WebsiteVersionsPanel } from "./WebsiteVersionsPanel";
import {
  WEBSITE_PATH,
  editorRenderContext,
  livePageUrl,
} from "./websiteHelpers";

export interface WebsiteEditorProps {
  pageId: string;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

/**
 * The page editor (builder-research/PLAN.md §3.1): sections on the left,
 * the real page in the middle, the selected section's settings on the
 * right. Every change autosaves as a draft; Publish puts it live.
 */
export function WebsiteEditor({
  pageId,
  onNavigatePage,
  setNotice,
}: WebsiteEditorProps) {
  const page = useWebsitePage(pageId);
  if (page.isLoading) {
    return (
      <CenteredLoadingSpinner label="Opening the page" className="min-h-80" />
    );
  }
  if (page.isError || !page.data) {
    return (
      <EditorMessage
        message="This page couldn’t open."
        onBack={() => onNavigatePage?.(WEBSITE_PATH)}
        onRetry={() => void page.refetch()}
      />
    );
  }
  return (
    <EditorErrorBoundary
      onBack={() => onNavigatePage?.(WEBSITE_PATH)}
      pageData={page.data}
    >
      <LoadedEditor
        key={pageId}
        initial={page.data}
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    </EditorErrorBoundary>
  );
}

function EditorMessage({
  message,
  onBack,
  onRetry,
  onDownload,
}: {
  message: string;
  onBack: () => void;
  onRetry?: () => void;
  onDownload?: () => void;
}) {
  return (
    <div className="grid place-items-center p-10 text-center">
      <p className="m-0 text-sm text-(--muted)">{message}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {onRetry ? <Button onClick={onRetry}>Try again</Button> : null}
        {onDownload ? (
          <Button variant="quiet" onClick={onDownload}>
            Download a copy of this page
          </Button>
        ) : null}
        <Button variant="quiet" onClick={onBack}>
          Back to Website
        </Button>
      </div>
    </div>
  );
}

/** Saves the page's words as a file, so nothing is lost if the editor fails. */
function downloadCopy(data: SitePageResponse) {
  const blob = new Blob([JSON.stringify(data.document, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${data.page.slug}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * If the editor itself fails, the rest of the admin keeps working and the
 * page's words can still be downloaded. Unsaved changes stay in this
 * browser and come back when the page is opened again.
 */
class EditorErrorBoundary extends Component<
  { children: ReactNode; onBack: () => void; pageData: SitePageResponse },
  { failed: boolean; attempt: number }
> {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) {
      return <div key={this.state.attempt}>{this.props.children}</div>;
    }
    return (
      <EditorMessage
        message="The editor stopped. Your saved work is safe; changes not yet saved are kept in this browser."
        onBack={this.props.onBack}
        onRetry={() =>
          this.setState((state) => ({
            failed: false,
            attempt: state.attempt + 1,
          }))
        }
        onDownload={() => downloadCopy(this.props.pageData)}
      />
    );
  }
}

/** Typing in a field must not trigger the editor's shortcuts. */
function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(
    element &&
    (element.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)),
  );
}

function LoadedEditor({
  initial,
  onNavigatePage,
  setNotice,
}: {
  initial: SitePageResponse;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const pageId = initial.page.id;
  const queryClient = useQueryClient();
  const overview = useWebsiteOverview();
  const courseCards = useWebsiteCourseCards();
  const brand = useAcademyBrand();
  const saveLook = useSaveWebsiteLook();
  const undoLook = useUndoWebsiteLook();
  const editor = useWebsiteEditor(initial);
  const { page, edit, undo, redo } = editor;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<SidePanelTab>("add");
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [selectIndexAfterAdd, setSelectIndexAfterAdd] = useState<number | null>(
    null,
  );
  // A phone-sized screen shows the phone view at full size.
  const [device, setDevice] = useState<EditorDevice>(() =>
    typeof window !== "undefined" && window.innerWidth < 768
      ? "phone"
      : "desktop",
  );
  const [previewing, setPreviewing] = useState(false);
  const [zoom, setZoom] = useState<EditorZoom>("fit");
  const [fullScreen, setFullScreen] = useState(false);

  // The shell's padding comes off while the editor is open (siteEditor.css).
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-site-editor", "");
    return () => root.removeAttribute("data-site-editor");
  }, []);
  const [previewMode, setPreviewMode] = useState<"light" | "dark" | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [publishProblems, setPublishProblems] = useState<string[] | null>(null);
  // A theme being tried: shown here only, until applied to the site.
  const [lookDraft, setLookDraft] = useState<SiteLook | null>(null);
  // On a narrow screen the panels slide over the page, one at a time.
  const [mobilePanel, setMobilePanel] = useState<"side" | "inspector" | null>(
    null,
  );

  const siteLook = overview.data?.look ?? DEFAULT_SITE_LOOK;
  const look: SiteLook = lookDraft ?? siteLook;
  // The canvas opens in the site's own colour mode.
  const savedMode: "light" | "dark" =
    look.colourMode === "dark"
      ? "dark"
      : look.colourMode === "light"
        ? "light"
        : typeof window !== "undefined" &&
            window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
  const mode = previewMode ?? savedMode;
  const previewLook = useMemo(
    (): SiteLook => ({ ...look, colourMode: mode }),
    [look, mode],
  );

  const otherPages = useMemo(
    () => (overview.data?.pages ?? []).filter((entry) => entry.id !== pageId),
    [overview.data?.pages, pageId],
  );
  const courses = courseCards.data?.courses;
  const choices = useMemo(
    () => ({ courses: courses ?? [], pages: otherPages }),
    [courses, otherPages],
  );
  // Only what the page draws from: a refreshed list with the same pages
  // and courses keeps the same context, so nothing is redrawn.
  const pageLinks = JSON.stringify(
    (overview.data?.pages ?? []).map(({ id, slug }) => [id, slug]),
  );
  const academyName = brand.data?.name ?? "Your academy";
  const renderContext = useMemo(
    () =>
      editorRenderContext({
        academyName,
        courses: courses ?? [],
        pages: (JSON.parse(pageLinks) as [string, string][]).map(
          ([id, slug]) => ({ id, slug }),
        ),
      }),
    [academyName, courses, pageLinks],
  );

  const selectedIndex = page.sections.findIndex(
    (entry) => entry.id === selectedId,
  );
  const selected = selectedIndex >= 0 ? page.sections[selectedIndex]! : null;
  const problemIds = useMemo(
    () => new Set(editor.problems.sectionIds),
    [editor.problems.sectionIds],
  );

  // Fixing what publishing asked for clears the list.
  useEffect(() => {
    if (publishProblems && editor.problems.problems.length === 0) {
      setPublishProblems(null);
    }
  }, [editor.problems.problems.length, publishProblems]);

  // A section that was just added becomes the selected one.
  useEffect(() => {
    if (selectIndexAfterAdd === null) return;
    const added = page.sections[selectIndexAfterAdd];
    if (added) {
      setSelectedId(added.id);
      setMobilePanel((panel) => (panel ? "inspector" : panel));
    }
    setSelectIndexAfterAdd(null);
  }, [page.sections, selectIndexAfterAdd]);

  // A deleted (or undone) section can't stay selected.
  useEffect(() => {
    if (selectedId && selectedIndex < 0) setSelectedId(null);
  }, [selectedId, selectedIndex]);

  // The page list on the Website page is read again after editing.
  useEffect(
    () => () => {
      void queryClient.invalidateQueries({ queryKey: websiteKeys.overview() });
    },
    [queryClient],
  );

  // Undo, redo, delete and Escape from the keyboard, whether the focus is
  // in the panels or in the page.
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const retrySaveRef = useRef(editor.retrySave);
  retrySaveRef.current = editor.retrySave;
  const sectionIds = page.sections.map((section) => section.id);
  const moveSelectedRef = useRef((by: number) => {
    void by;
  });
  moveSelectedRef.current = (by: number) => {
    const sectionId = selectedRef.current;
    const from = sectionId ? sectionIds.indexOf(sectionId) : -1;
    if (
      sectionId &&
      from >= 0 &&
      from + by >= 0 &&
      from + by < sectionIds.length
    ) {
      edit({ type: "move", sectionId, toIndex: from + by });
    }
  };

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      const typing = isTypingTarget(event.target);
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (modifier && key === "z" && !typing) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (modifier && key === "y" && !typing) {
        event.preventDefault();
        redo();
      } else if (modifier && key === "s") {
        event.preventDefault();
        retrySaveRef.current();
      } else if (modifier && key === "d" && selectedRef.current && !typing) {
        event.preventDefault();
        edit({ type: "duplicate", sectionId: selectedRef.current });
      } else if (
        event.altKey &&
        (event.key === "ArrowUp" || event.key === "ArrowDown") &&
        selectedRef.current &&
        !typing
      ) {
        event.preventDefault();
        moveSelectedRef.current(event.key === "ArrowUp" ? -1 : 1);
      } else if (key === "f" && !modifier && !event.altKey && !typing) {
        setFullScreen((on) => !on);
      } else if (event.key === "Escape" && !typing) {
        setSelectedId(null);
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedRef.current &&
        !typing
      ) {
        event.preventDefault();
        edit({ type: "remove", sectionId: selectedRef.current });
      }
    },
    [edit, redo, undo],
  );
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

  // Copy and paste whole sections, between pages and tabs too: what is
  // copied is the section's settings, marked as ours.
  const pageRef = useRef(page);
  pageRef.current = page;
  const onCopy = useCallback(
    (event: ClipboardEvent) => {
      if (isTypingTarget(event.target)) return;
      const selection = (
        event.target as Node | null
      )?.ownerDocument?.getSelection();
      if (selection && !selection.isCollapsed) return;
      const section = pageRef.current.sections.find(
        (entry) => entry.id === selectedRef.current,
      );
      if (!section || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData(
        "text/plain",
        JSON.stringify({ [SECTION_CLIPBOARD_KEY]: section }),
      );
      setNotice?.("Section copied. Paste it on any page with Ctrl+V.");
    },
    [setNotice],
  );
  const insertCopied = useCallback(
    (text: string) => {
      const section = sectionFromClipboard(text);
      if (!section) return false;
      const current = pageRef.current;
      const at = current.sections.findIndex(
        (entry) => entry.id === selectedRef.current,
      );
      const index = at >= 0 ? at + 1 : current.sections.length;
      edit({ type: "insert", section, index });
      setSelectIndexAfterAdd(index);
      return true;
    },
    [edit],
  );
  const onPaste = useCallback(
    (event: ClipboardEvent) => {
      if (isTypingTarget(event.target)) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (insertCopied(text)) event.preventDefault();
    },
    [insertCopied],
  );
  useEffect(() => {
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [onCopy, onPaste]);

  function sectionAction(action: SectionAction, sectionId: string) {
    const from = sectionIds.indexOf(sectionId);
    switch (action) {
      case "up":
      case "down": {
        const to = from + (action === "up" ? -1 : 1);
        if (to >= 0 && to < sectionIds.length) {
          edit({ type: "move", sectionId, toIndex: to });
        }
        return;
      }
      case "duplicate":
        edit({ type: "duplicate", sectionId });
        return;
      case "delete":
        edit({ type: "remove", sectionId });
        setNotice?.("Section deleted. Ctrl+Z brings it back.");
        return;
      case "copy": {
        const section = page.sections[from];
        if (!section) return;
        void navigator.clipboard
          ?.writeText(JSON.stringify({ [SECTION_CLIPBOARD_KEY]: section }))
          .then(() =>
            setNotice?.("Section copied. Paste it on any page with Ctrl+V."),
          )
          .catch(() => setNotice?.("Copying isn't allowed in this browser."));
      }
    }
  }

  const insertIndex =
    insertAt ?? (selectedIndex >= 0 ? selectedIndex + 1 : page.sections.length);
  const insertLabel =
    insertIndex >= page.sections.length
      ? "at the end of the page"
      : insertIndex === 0
        ? "at the top of the page"
        : `after ${SECTION_CATALOG[page.sections[insertIndex - 1]!.type].label}`;

  function addSection(preset: SitePreset) {
    if (!canAddSection(page)) return;
    edit({
      type: "insert",
      section: presetSection(preset, look.themeId),
      index: insertIndex,
    });
    setSelectIndexAfterAdd(insertIndex);
    setInsertAt(null);
  }

  async function applyLook() {
    if (!lookDraft) return;
    try {
      await saveLook.mutateAsync(lookDraft);
      setLookDraft(null);
      setNotice?.("The new theme is on every page of your site.");
    } catch (failure) {
      setNotice?.(getApiError(failure).message);
    }
  }

  async function putBackLook() {
    try {
      await undoLook.mutateAsync();
      setNotice?.("The theme before is back.");
    } catch (failure) {
      setNotice?.(getApiError(failure).message);
    }
  }

  async function publishPage() {
    setPublishProblems(null);
    const problems = await editor.publish();
    if (problems) {
      setPublishProblems(problems);
      const first = editor.problems.sectionIds[0];
      if (first) setSelectedId(first);
    } else {
      setNotice?.("Your page is live.");
    }
  }

  async function goBack() {
    await editor.settle();
    onNavigatePage?.(WEBSITE_PATH);
  }

  const status = editor.current.page.status;
  const { saveState } = editor;
  const linkButton =
    "cursor-pointer border-none bg-transparent p-0 font-semibold text-inherit underline";
  const themeName = lookDraft ? SITE_THEMES[lookDraft.themeId].name : "";

  const [notice, noticeTone]: [ReactNode, "error" | "info"] = editor.conflict
    ? [
        <span key="conflict">
          This page was changed somewhere else since you opened it.{" "}
          <button
            type="button"
            className={linkButton}
            onClick={editor.keepMine}
          >
            Keep my version
          </button>{" "}
          or{" "}
          <button
            type="button"
            className={linkButton}
            onClick={editor.takeTheirs}
          >
            use the other version
          </button>
          . The one you don’t choose stays in Undo.
        </span>,
        "error",
      ]
    : publishProblems
      ? [
          <div key="problems">
            <p className="m-0 font-semibold">
              Fill these in, then publish again:
            </p>
            <ul className="m-0 mt-1 list-disc pl-5">
              {publishProblems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>,
          "error",
        ]
      : saveState.kind === "error"
        ? [
            <span key="error">
              {saveState.message} Your changes are kept on this device.{" "}
              <button
                type="button"
                className={linkButton}
                onClick={editor.retrySave}
              >
                Try again
              </button>
            </span>,
            "error",
          ]
        : lookDraft
          ? [
              <span key="theme">
                Trying a new look ({themeName} theme) on this screen only.{" "}
                <button
                  type="button"
                  className={linkButton}
                  disabled={saveLook.isPending}
                  onClick={() => void applyLook()}
                >
                  {saveLook.isPending ? "Applying…" : "Apply to site"}
                </button>{" "}
                or{" "}
                <button
                  type="button"
                  className={linkButton}
                  onClick={() => setLookDraft(null)}
                >
                  cancel
                </button>
                .
              </span>,
              "info",
            ]
          : overview.data?.previousLook
            ? [
                <span key="undo-theme">
                  The site’s theme changed a moment ago.{" "}
                  <button
                    type="button"
                    className={linkButton}
                    disabled={undoLook.isPending}
                    onClick={() => void putBackLook()}
                  >
                    Undo the theme change
                  </button>
                </span>,
                "info",
              ]
            : editor.restoredCopy
              ? [
                  <span key="restored">
                    Changes you hadn’t saved last time were kept in this browser
                    and are back.{" "}
                    <button
                      type="button"
                      className={linkButton}
                      onClick={editor.dismissRestored}
                    >
                      OK
                    </button>
                  </span>,
                  "info",
                ]
              : editor.otherTab
                ? [
                    <span key="tab">
                      This page is also open in another tab. Edit it in one tab
                      at a time.
                    </span>,
                    "info",
                  ]
                : [null, "info"];

  const problemCount = editor.problems.problems.length;
  const bar: WebsiteEditorBarState = {
    title: editor.current.page.title,
    slug: editor.current.page.slug,
    status,
    saveLabel: saveStateLabel(saveState),
    previewMode: mode,
    device,
    canUndo: editor.canUndo,
    canRedo: editor.canRedo,
    liveUrl: livePageUrl(editor.current.page),
    publishLabel: editor.publishing
      ? "Publishing…"
      : status === "draft"
        ? "Publish"
        : status === "changed" || editor.unsaved
          ? "Publish changes"
          : "Published",
    publishDisabled:
      editor.publishing ||
      saveState.kind === "conflict" ||
      (status === "published" && !editor.unsaved && problemCount === 0),
    notice,
    noticeTone,
    previewing,
    onTogglePreview: () => setPreviewing((on) => !on),
    zoom,
    onZoom: () =>
      setZoom((current) =>
        current === "fit"
          ? 0.5
          : current === 0.5
            ? 0.75
            : current === 0.75
              ? 1
              : "fit",
      ),
    fullScreen,
    onToggleFullScreen: () => setFullScreen((on) => !on),
    onBack: () => void goBack(),
    onUndo: undo,
    onRedo: redo,
    onDevice: setDevice,
    onTogglePreviewMode: () =>
      setPreviewMode((current) =>
        (current ?? savedMode) === "light" ? "dark" : "light",
      ),
    onOpenVersions: () => setShowVersions(true),
    onPublish: () => void publishPage(),
  };

  const sidePanel = (
    <EditorSidePanel
      tab={panelTab}
      onTab={setPanelTab}
      page={page}
      look={look}
      selectedId={selectedId}
      insertLabel={insertLabel}
      savingLook={saveLook.isPending}
      onAdd={addSection}
      onSelect={(id) => {
        setSelectedId(id);
        setMobilePanel((panel) => (panel ? "inspector" : panel));
      }}
      onEdit={edit}
      onLook={(next) =>
        setLookDraft(
          JSON.stringify(next) === JSON.stringify(siteLook) ? null : next,
        )
      }
    />
  );
  const inspector = selected ? (
    <EditorInspector
      key={selected.id}
      section={selected}
      index={selectedIndex}
      count={page.sections.length}
      look={previewLook}
      device={device}
      choices={choices}
      onEdit={edit}
      onClose={() => {
        setSelectedId(null);
        setMobilePanel(null);
      }}
    />
  ) : null;

  const panelBorder = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

  return (
    <>
      {/* The editor fills the shell's main area (siteEditor.css), as Chats
          does; on a phone it stops at the bottom navigation's top edge. */}
      <div
        className="site-editor flex flex-col overflow-hidden bg-(--surface) min-[641px]:absolute min-[641px]:inset-0 max-[640px]:fixed max-[640px]:inset-x-0 max-[640px]:top-0 max-[640px]:bottom-[calc(58px+var(--app-viewport-safe-area-max-bottom,0px))]"
        {...{ [MOBILE_NAV_KEEP_ATTRIBUTE]: "" }}
      >
        <WebsiteEditorBar bar={bar} />
        <div className="relative flex min-h-0 flex-1">
          <aside
            className={cn(
              "hidden w-76 shrink-0 border-r bg-(--surface)",
              // Below 1536px one panel at a time: a selected section's
              // settings take this panel's place, so the page keeps room.
              !fullScreen && (inspector ? "2xl:block" : "lg:block"),
              panelBorder,
            )}
          >
            {sidePanel}
          </aside>
          <EditorCanvas
            page={page}
            look={previewLook}
            context={renderContext}
            device={device}
            preview={previewing}
            zoom={zoom}
            onAction={sectionAction}
            onDropSection={(sectionId, beforeId) =>
              edit({
                type: "move",
                sectionId,
                toIndex: indexForDrop(sectionIds, sectionId, beforeId),
              })
            }
            onClipboard={(event) =>
              event.type === "copy" ? onCopy(event) : onPaste(event)
            }
            onWords={(sectionId, patch, coalesceKey) =>
              edit({ type: "settings", sectionId, patch, coalesceKey })
            }
            selectedId={selectedId}
            problemIds={problemIds}
            onKeyDown={onKeyDown}
            onSelect={(id) => {
              setSelectedId(id);
              setInsertAt(null);
              if (id)
                setMobilePanel((panel) =>
                  panel === null ? panel : "inspector",
                );
            }}
            onInsertAt={(index) => {
              // The Add panel shows in the settings' place.
              setSelectedId(null);
              setInsertAt(index);
              setPanelTab("add");
              setMobilePanel("side");
            }}
          />
          {inspector && !fullScreen ? (
            <aside
              className={cn(
                "hidden w-84 shrink-0 border-l bg-(--surface) lg:block",
                panelBorder,
              )}
            >
              {inspector}
            </aside>
          ) : null}

          {/* Narrow screens: one panel at a time, over the page. */}
          {mobilePanel ? (
            <div className="absolute inset-0 z-10 flex lg:hidden">
              <button
                type="button"
                aria-label="Close the panel"
                className="absolute inset-0 cursor-default border-none bg-black/35"
                onClick={() => setMobilePanel(null)}
              />
              <div className="relative ml-auto h-full w-[min(380px,100%)] bg-(--surface) shadow-[-12px_0_40px_-20px_rgb(0_0_0/.5)]">
                {mobilePanel === "inspector" && inspector
                  ? inspector
                  : sidePanel}
              </div>
            </div>
          ) : null}
        </div>
        <div
          className={cn(
            "flex items-center justify-around gap-1 border-t p-1.5 lg:hidden",
            panelBorder,
          )}
        >
          {[
            { tab: "add" as const, label: "Add", Icon: Plus },
            { tab: "layers" as const, label: "Layers", Icon: Stack },
            { tab: "theme" as const, label: "Theme", Icon: Palette },
          ].map(({ tab, label, Icon }) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setPanelTab(tab);
                setMobilePanel("side");
              }}
              className="flex h-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border-none bg-transparent text-[11px] font-semibold text-(--muted) hover:bg-(--hover) hover:text-(--text)"
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
          {selected ? (
            <button
              type="button"
              onClick={() => setMobilePanel("inspector")}
              className="flex h-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border-none bg-(--accent)/12 text-[11px] font-semibold text-(--accent)"
            >
              <span className="text-[13px] leading-none font-bold">Edit</span>
              {SECTION_CATALOG[selected.type].label}
            </button>
          ) : null}
        </div>
      </div>
      <WebsiteVersionsPanel
        isOpen={showVersions}
        onClose={() => setShowVersions(false)}
        page={editor.current}
        onChanged={(next, what) => {
          editor.setCurrent(next);
          setNotice?.(
            what === "details"
              ? "The page’s details are saved."
              : "The live page changed.",
          );
        }}
      />
    </>
  );
}
