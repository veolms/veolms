import type { SiteLook, SiteSection } from "@veolms/contracts";
import { siteFontUrl } from "../websiteHelpers";
import {
  escapeHtml,
  orderSections,
  renderSectionHtml,
  renderSitePage,
  siteAttributes,
  siteCss,
  type SiteRenderContext,
} from "@veolms/site-render";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EditablePage } from "./pageDocument";
import { markEditableWords, patchForWords } from "./canvasText";
import { startListDrag } from "./listDrag";
import type { SettingUpdate } from "./pageDocument";
import { SECTION_CATALOG } from "./sectionCatalog";

export type EditorDevice = "phone" | "tablet" | "desktop";
/** "fit" scales the page to the space there is. */
export type EditorZoom = "fit" | 0.5 | 0.75 | 1;
/** What the selected section's own toolbar asks for. */
export type SectionAction = "up" | "down" | "duplicate" | "copy" | "delete";

const DEVICE_WIDTH: Record<EditorDevice, number> = {
  phone: 390,
  tablet: 820,
  desktop: 1280,
};

/**
 * Only the editor's outlines and "Add section" bars; the page itself is
 * styled by the theme, exactly as when it is live. The outline colours are
 * the admin's own accent and danger colours, handed in as variables.
 */
const EDITOR_CSS = `
html,body{margin:0;min-height:100%}
a{cursor:default}
[data-ed-section]{position:relative;cursor:pointer}
[data-ed-section]:has(.vp-header--sticky){position:sticky;top:0;z-index:60}
[data-ed-section]::after{content:"";position:absolute;inset:0;pointer-events:none;outline:2px solid transparent;outline-offset:-2px;transition:outline-color .15s}
[data-ed-section]:hover::after{outline-color:color-mix(in srgb,var(--ed-accent) 55%,transparent)}
[data-ed-section][data-selected]::after{outline:2px solid var(--ed-accent)}
[data-ed-section][data-problem]::after{outline:2px dashed var(--ed-danger)}
[data-ed-section] .ed-tag{position:absolute;top:8px;left:8px;z-index:3;font:600 11px/1 system-ui,sans-serif;color:#fff;background:var(--ed-accent);border-radius:6px;padding:5px 7px;opacity:0;pointer-events:none;transition:opacity .15s}
[data-ed-section]:hover .ed-tag,[data-ed-section][data-selected] .ed-tag{opacity:1}
[data-ed-section][data-problem] .ed-tag{background:var(--ed-danger);opacity:1}
.ed-insert{position:relative;height:0;z-index:4}
.ed-insert button{position:absolute;left:50%;top:0;transform:translate(-50%,-50%);font:600 12px/1 system-ui,sans-serif;color:#fff;background:var(--ed-accent);border:0;border-radius:999px;padding:7px 12px;cursor:pointer;opacity:0;transition:opacity .15s;box-shadow:0 6px 18px -6px rgb(0 0 0/.4)}
.ed-insert:hover button,.ed-insert button:focus-visible{opacity:1}
@media (hover:none){.ed-insert button{opacity:.85}}
.ed-insert::before{content:"";position:absolute;left:0;right:0;top:-14px;height:28px}
.ed-empty{min-height:60vh;display:grid;place-items:center;font:500 15px/1.5 system-ui,sans-serif;color:#64748b;text-align:center;padding:24px}
.ed-empty button{margin-top:12px;font:600 14px/1 system-ui,sans-serif;color:#fff;background:var(--ed-accent);border:0;border-radius:10px;padding:12px 16px;cursor:pointer}
.ed-hidden-note{position:absolute;top:8px;right:8px;z-index:3;font:600 11px/1 system-ui,sans-serif;color:#0f172a;background:#fde68a;border-radius:6px;padding:5px 7px}
.ed-bar{position:absolute;top:8px;right:8px;z-index:61;display:none;gap:2px;padding:3px;border-radius:10px;background:#0f172a;box-shadow:0 8px 24px -10px rgb(0 0 0/.6)}
[data-ed-section][data-selected] .ed-bar{display:flex}
.ed-bar button{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:7px;background:transparent;color:#e2e8f0;cursor:pointer;padding:0}
.ed-bar button:hover,.ed-bar button:focus-visible{background:rgb(255 255 255/.14);color:#fff}
.ed-bar button[data-ed-action=drag]{cursor:grab;touch-action:none}
.ed-bar button[data-ed-action=delete]:hover{background:var(--ed-danger)}
.ed-bar svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
[data-ed-section][data-selected] [data-ed-field]{cursor:text}
[data-ed-section][data-selected] [data-ed-field]:hover{outline:1px dashed color-mix(in srgb,var(--ed-accent) 70%,transparent);outline-offset:3px}
[data-ed-field][contenteditable]{outline:2px solid var(--ed-accent)!important;outline-offset:3px;cursor:text}
.vp-buybar{position:relative!important}
.vp-buybar-space{display:none}
@media (max-width:719px){.vp-hide-phone{display:block!important;opacity:.45}}
@media (min-width:720px){.vp-hide-desktop{display:block!important;opacity:.45}}
@media (min-width:720px) and (max-width:1023px){.vp-t-hide{display:block!important;opacity:.45}}
@media (max-width:719px){.vp-p-hide{display:block!important;opacity:.45}}
`;

const FRAME_DOCUMENT = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style id="vp-site-css"></style><style>${EDITOR_CSS}</style></head><body><div id="ed-page"></div></body></html>`;

/** One section as the canvas holds it: drawn once per version of it. */
interface DrawnSection {
  section: SiteSection;
  context: SiteRenderContext;
  element: HTMLElement;
}

const ICON = (path: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;

/** The selected section's own buttons, drawn inside the page. */
const SECTION_BAR = [
  [
    "drag",
    "Drag to move",
    ICON(
      `<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>`,
    ),
  ],
  ["up", "Move up", ICON(`<path d="M12 19V5M5 12l7-7 7 7"/>`)],
  ["down", "Move down", ICON(`<path d="M12 5v14M19 12l-7 7-7-7"/>`)],
  [
    "duplicate",
    "Duplicate (Ctrl+D)",
    ICON(
      `<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>`,
    ),
  ],
  [
    "copy",
    "Copy (Ctrl+C), then paste on any page",
    ICON(
      `<path d="M9 5h6M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z"/><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/>`,
    ),
  ],
  [
    "delete",
    "Delete (Ctrl+Z brings it back)",
    ICON(`<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>`),
  ],
]
  .map(
    ([action, label, icon]) =>
      `<button type="button" data-ed-action="${action}" aria-label="${label}" title="${label}">${icon}</button>`,
  )
  .join("");

function sectionInner(section: SiteSection, context: SiteRenderContext) {
  const html =
    renderSectionHtml(section, context) ||
    `<div class="ed-empty" style="min-height:120px">Nothing to show yet: add content on the right.</div>`;
  const hideOn = section.settings.hideOn;
  const hiddenNote =
    hideOn && hideOn !== "none"
      ? `<span class="ed-hidden-note">Hidden on ${hideOn}</span>`
      : "";
  return `<span class="ed-tag">${escapeHtml(SECTION_CATALOG[section.type].label)}</span><div class="ed-bar" role="toolbar" aria-label="Section">${SECTION_BAR}</div>${hiddenNote}${html}`;
}

/** The theme's styles and the editor's own outline colours. */
function styleFrame(
  frameDocument: Document,
  css: string,
  attributes: Record<string, string>,
) {
  const style = frameDocument.getElementById("vp-site-css");
  if (style) style.textContent = css;
  const body = frameDocument.body;
  body.className = "vp-site";
  for (const [name, value] of Object.entries(attributes)) {
    body.setAttribute(name, value);
  }
  const colours = getComputedStyle(document.documentElement);
  body.style.setProperty(
    "--ed-accent",
    colours.getPropertyValue("--accent").trim() || "#6366f1",
  );
  body.style.setProperty(
    "--ed-danger",
    colours.getPropertyValue("--danger").trim() || "#f43f5e",
  );
}

function insertBar(frameDocument: Document, index: number): HTMLElement {
  const bar = frameDocument.createElement("div");
  bar.className = "ed-insert";
  bar.innerHTML = `<button type="button" data-ed-insert="${index}">+ Add section</button>`;
  return bar;
}

/**
 * Brings the frame's page up to date, touching only what changed: a
 * section is drawn again only when it changed (edits keep untouched
 * sections as the same objects), and nodes are moved only when the order
 * changed. The scroll position stays where it is.
 */
function reconcile(
  frameDocument: Document,
  drawn: Map<string, DrawnSection>,
  page: EditablePage,
  context: SiteRenderContext,
  /** A section whose words are being typed on the page: left as it is. */
  editingId: string | null,
) {
  const root = frameDocument.getElementById("ed-page");
  if (!root) return;
  if (page.sections.length === 0) {
    drawn.clear();
    root.innerHTML = `<div class="ed-empty"><div>This page is empty.<br><button type="button" data-ed-insert="0">Add the first section</button></div></div>`;
    return;
  }
  const ordered = orderSections(page.sections);
  const keep = new Set(ordered.map((section) => section.id));
  for (const [id, entry] of drawn) {
    if (!keep.has(id)) {
      entry.element.remove();
      drawn.delete(id);
    }
  }
  const wanted: HTMLElement[] = [];
  ordered.forEach((section, position) => {
    let entry = drawn.get(section.id);
    if (!entry) {
      const element = frameDocument.createElement("div");
      element.setAttribute("data-ed-section", section.id);
      element.innerHTML = sectionInner(section, context);
      markEditableWords(element, section);
      entry = { section, context, element };
      drawn.set(section.id, entry);
    } else if (
      section.id !== editingId &&
      (entry.section !== section || entry.context !== context)
    ) {
      entry.element.innerHTML = sectionInner(section, context);
      markEditableWords(entry.element, section);
      entry.section = section;
      entry.context = context;
    }
    const documentIndex = page.sections.indexOf(section);
    if (position === 0) wanted.push(insertBar(frameDocument, documentIndex));
    wanted.push(entry.element);
    wanted.push(insertBar(frameDocument, documentIndex + 1));
  });
  // Sections in the right order already: only the small bars are renewed.
  const sectionsNow = [...root.children].filter((child) =>
    child.hasAttribute("data-ed-section"),
  );
  const inOrder =
    sectionsNow.length === ordered.length &&
    sectionsNow.every(
      (child, at) => child === drawn.get(ordered[at]!.id)?.element,
    );
  if (inOrder) {
    root
      .querySelectorAll(":scope > .ed-insert, :scope > .ed-empty")
      .forEach((node) => node.remove());
    ordered.forEach((section, position) => {
      const element = drawn.get(section.id)!.element;
      const documentIndex = page.sections.indexOf(section);
      if (position === 0) {
        root.insertBefore(insertBar(frameDocument, documentIndex), element);
      }
      element.after(insertBar(frameDocument, documentIndex + 1));
    });
  } else {
    root.replaceChildren(...wanted);
  }
}

/**
 * The page as visitors will see it, drawn by the same renderer the live
 * page uses, in the same order, inside a frame sized like a phone, tablet
 * or computer and scaled to fit. Clicking a section selects it; the bars
 * between sections add one there. In preview, the whole live page is
 * shown with its script running (animations, counters, countdowns), in a
 * sandboxed frame that can't reach the admin.
 */
export function EditorCanvas({
  page,
  look,
  context,
  device,
  preview,
  selectedId,
  problemIds,
  zoom,
  onSelect,
  onInsertAt,
  onKeyDown,
  onAction,
  onDropSection,
  onWords,
  onClipboard,
}: {
  page: EditablePage;
  look: SiteLook;
  context: SiteRenderContext;
  device: EditorDevice;
  preview: boolean;
  selectedId: string | null;
  problemIds: ReadonlySet<string>;
  onSelect: (sectionId: string | null) => void;
  onInsertAt: (index: number) => void;
  zoom: EditorZoom;
  /** Keys pressed while the page has the focus, for the editor's shortcuts. */
  onKeyDown: (event: KeyboardEvent) => void;
  onAction: (action: SectionAction, sectionId: string) => void;
  /** A section dragged on the page, dropped before another (or last). */
  onDropSection: (sectionId: string, beforeId: string | null) => void;
  /** Words typed on the page, as a settings patch for that section. */
  onWords: (
    sectionId: string,
    patch: Record<string, SettingUpdate>,
    coalesceKey: string,
  ) => void;
  /** Copy and paste inside the page, for copying whole sections. */
  onClipboard: (event: ClipboardEvent) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drawn = useRef(new Map<string, DrawnSection>());
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [ready, setReady] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const stopEditing = useRef<() => void>(() => undefined);
  const handlers = useRef({
    onSelect,
    onInsertAt,
    onKeyDown,
    onAction,
    onDropSection,
    onWords,
    onClipboard,
  });
  handlers.current = {
    onSelect,
    onInsertAt,
    onKeyDown,
    onAction,
    onDropSection,
    onWords,
    onClipboard,
  };

  // The frame's size follows the space it has.
  useLayoutEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    // Measured now as well, so the first paint is already to scale (the
    // observer only reports after it).
    setBox({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setBox({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Clicks inside the page select sections; links don't navigate. Keys
  // reach the editor's shortcuts as if pressed outside the frame.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !ready) return;
    const frameDocument = frame.contentDocument;
    if (!frameDocument) return;
    const root = frameDocument.getElementById("ed-page");
    const sectionOf = (node: Element) =>
      node.closest("[data-ed-section]")?.getAttribute("data-ed-section") ??
      null;

    /** Lets the creator type in a marked element of the selected section. */
    const startEditing = (
      sectionId: string,
      element: HTMLElement,
      point: { x: number; y: number },
    ) => {
      stopEditing.current();
      const path = element.getAttribute("data-ed-field") ?? "";
      const coalesceKey = `${sectionId}:${path.split(/[.#]/u)[0]}`;
      let composing = false;
      const send = () =>
        handlers.current.onWords(
          sectionId,
          patchForWords(
            path,
            (element.textContent ?? "").replace(/\s+/gu, " "),
          ),
          coalesceKey,
        );
      const onInput = () => {
        if (!composing) send();
      };
      const onCompositionStart = () => {
        composing = true;
      };
      const onCompositionEnd = () => {
        composing = false;
        send();
      };
      const onKey = (keyEvent: KeyboardEvent) => {
        if (
          (keyEvent.key === "Enter" && !keyEvent.shiftKey) ||
          keyEvent.key === "Escape"
        ) {
          keyEvent.preventDefault();
          element.blur();
        }
      };
      const onPaste = (pasteEvent: ClipboardEvent) => {
        pasteEvent.preventDefault();
        const text = pasteEvent.clipboardData?.getData("text/plain") ?? "";
        frameDocument.execCommand(
          "insertText",
          false,
          text.replace(/\s+/gu, " "),
        );
      };
      const finish = () => {
        element.removeEventListener("input", onInput);
        element.removeEventListener("compositionstart", onCompositionStart);
        element.removeEventListener("compositionend", onCompositionEnd);
        element.removeEventListener("keydown", onKey);
        element.removeEventListener("paste", onPaste);
        element.removeEventListener("blur", finish);
        element.removeAttribute("contenteditable");
        const entry = drawn.current.get(sectionId);
        // Drawn again from the saved words once typing ends.
        if (entry) entry.context = { ...entry.context };
        stopEditing.current = () => undefined;
        setEditingId(null);
      };
      element.setAttribute("contenteditable", "plaintext-only");
      if (element.contentEditable !== "plaintext-only") {
        element.setAttribute("contenteditable", "true");
      }
      element.addEventListener("input", onInput);
      element.addEventListener("compositionstart", onCompositionStart);
      element.addEventListener("compositionend", onCompositionEnd);
      element.addEventListener("keydown", onKey);
      element.addEventListener("paste", onPaste);
      element.addEventListener("blur", finish);
      stopEditing.current = () => element.blur();
      setEditingId(sectionId);
      element.focus();
      const range = frameDocument.caretRangeFromPoint?.(point.x, point.y);
      if (range) {
        const selection = frameDocument.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const handle = target?.closest("[data-ed-action=drag]");
      if (!handle || !root || event.button !== 0) return;
      const sectionId = sectionOf(handle);
      if (!sectionId) return;
      event.preventDefault();
      startListDrag({
        doc: frameDocument,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        draggedId: sectionId,
        items: () =>
          [
            ...root.querySelectorAll<HTMLElement>(":scope > [data-ed-section]"),
          ].map((element) => ({
            id: element.getAttribute("data-ed-section") ?? "",
            element,
          })),
        onDrop: (beforeId) =>
          handlers.current.onDropSection(sectionId, beforeId),
      });
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      const action = target.closest<HTMLElement>("[data-ed-action]");
      if (action) {
        event.preventDefault();
        const name = action.dataset["edAction"];
        const sectionId = sectionOf(action);
        if (sectionId && name && name !== "drag") {
          handlers.current.onAction(name as SectionAction, sectionId);
        }
        return;
      }
      const field = target.closest<HTMLElement>("[data-ed-field]");
      const sectionElement = target.closest("[data-ed-section]");
      if (field?.isContentEditable) return;
      if (field && sectionElement?.hasAttribute("data-selected")) {
        event.preventDefault();
        startEditing(
          sectionElement.getAttribute("data-ed-section") ?? "",
          field,
          { x: event.clientX, y: event.clientY },
        );
        return;
      }
      const insert = target.closest("[data-ed-insert]");
      if (insert) {
        event.preventDefault();
        handlers.current.onInsertAt(
          Number(insert.getAttribute("data-ed-insert")),
        );
        return;
      }
      if (target.closest("a, button, summary")) event.preventDefault();
      const section = target.closest("[data-ed-section]");
      handlers.current.onSelect(
        section?.getAttribute("data-ed-section") ?? null,
      );
    };
    const onKey = (event: KeyboardEvent) => handlers.current.onKeyDown(event);
    frameDocument.addEventListener("click", onClick);
    frameDocument.addEventListener("keydown", onKey);
    frameDocument.addEventListener("pointerdown", onPointerDown);
    const onClip = (event: ClipboardEvent) =>
      handlers.current.onClipboard(event);
    frameDocument.addEventListener("copy", onClip);
    frameDocument.addEventListener("paste", onClip);
    return () => {
      frameDocument.removeEventListener("copy", onClip);
      frameDocument.removeEventListener("paste", onClip);
      frameDocument.removeEventListener("click", onClick);
      frameDocument.removeEventListener("keydown", onKey);
      frameDocument.removeEventListener("pointerdown", onPointerDown);
    };
  }, [ready]);

  // The theme's styles: written again only when the look changes.
  const css = useMemo(
    () => siteCss(look, undefined, undefined, siteFontUrl),
    [look],
  );
  const attributes = useMemo(() => siteAttributes(look), [look]);
  useEffect(() => {
    const frameDocument = frameRef.current?.contentDocument;
    if (!ready || !frameDocument) return;
    styleFrame(frameDocument, css, attributes);
  }, [attributes, css, ready]);

  // The sections: only the changed ones are drawn again.
  useEffect(() => {
    const frameDocument = frameRef.current?.contentDocument;
    if (!ready || !frameDocument) return;
    reconcile(frameDocument, drawn.current, page, context, editingId);
  }, [page, context, ready, editingId]);

  // Typing on the page ends when another section is chosen.
  useEffect(() => {
    if (editingId && editingId !== selectedId) stopEditing.current();
  }, [editingId, selectedId]);

  // Selection and problem marks: two attributes, nothing redrawn.
  useEffect(() => {
    if (!ready) return;
    for (const [id, entry] of drawn.current) {
      entry.element.toggleAttribute("data-selected", id === selectedId);
      entry.element.toggleAttribute("data-problem", problemIds.has(id));
    }
  }, [page, problemIds, ready, selectedId]);

  // Bring the selected section into view when it changes.
  useEffect(() => {
    if (!selectedId || !ready) return;
    const element = drawn.current.get(selectedId)?.element;
    const rect = element?.getBoundingClientRect();
    const view = frameRef.current?.contentWindow;
    if (!rect || !view) return;
    if (rect.top < 0 || rect.top > view.innerHeight * 0.7) {
      element?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedId, ready]);

  // The whole live page, only while previewing.
  const previewHtml = useMemo(
    () =>
      preview ? renderSitePage({ document: page, look, context }).html : "",
    [context, look, page, preview],
  );

  const width = DEVICE_WIDTH[device];
  const available = Math.max(box.width - 32, 200);
  const scale = zoom === "fit" ? Math.min(1, available / width) : zoom;
  const frameHeight = Math.max(box.height - 32, 200) / scale;

  return (
    <div
      ref={boxRef}
      className="relative min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden bg-[color-mix(in_srgb,var(--canvas)_70%,var(--surface))]"
    >
      {/* Room for a page zoomed wider than the space: it scrolls sideways. */}
      <div
        aria-hidden="true"
        style={{ width: width * scale + 32, height: 1 }}
      />
      <div
        className="absolute top-4 origin-top-left overflow-hidden rounded-xl bg-white shadow-[0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent),0_24px_60px_-30px_rgb(0_0_0/.5)]"
        style={{
          left: Math.max(16, (box.width - width * scale) / 2),
          width,
          height: frameHeight,
          transform: `scale(${scale})`,
        }}
      >
        <iframe
          ref={frameRef}
          title="Page editor"
          className={preview ? "hidden" : "block size-full border-0"}
          srcDoc={FRAME_DOCUMENT}
          onLoad={() => {
            drawn.current.clear();
            setReady(true);
          }}
        />
        {preview ? (
          <iframe
            title="Page preview"
            className="block size-full border-0"
            sandbox="allow-scripts"
            srcDoc={previewHtml}
          />
        ) : null}
      </div>
    </div>
  );
}
