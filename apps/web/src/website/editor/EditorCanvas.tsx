import type { SiteLook, SiteSection } from "@veolms/contracts";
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
import { SECTION_CATALOG } from "./sectionCatalog";

export type EditorDevice = "phone" | "tablet" | "desktop";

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
.vp-buybar{position:relative!important}
.vp-buybar-space{display:none}
@media (max-width:719px){.vp-hide-phone{display:block!important;opacity:.45}}
@media (min-width:720px){.vp-hide-desktop{display:block!important;opacity:.45}}
`;

const FRAME_DOCUMENT = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style id="vp-site-css"></style><style>${EDITOR_CSS}</style></head><body><div id="ed-page"></div></body></html>`;

/** One section as the canvas holds it: drawn once per version of it. */
interface DrawnSection {
  section: SiteSection;
  context: SiteRenderContext;
  element: HTMLElement;
}

function sectionInner(section: SiteSection, context: SiteRenderContext) {
  const html =
    renderSectionHtml(section, context) ||
    `<div class="ed-empty" style="min-height:120px">Nothing to show yet: add content on the right.</div>`;
  const hideOn = section.settings.hideOn;
  const hiddenNote =
    hideOn && hideOn !== "none"
      ? `<span class="ed-hidden-note">Hidden on ${hideOn}</span>`
      : "";
  return `<span class="ed-tag">${escapeHtml(SECTION_CATALOG[section.type].label)}</span>${hiddenNote}${html}`;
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
      entry = { section, context, element };
      drawn.set(section.id, entry);
    } else if (entry.section !== section || entry.context !== context) {
      entry.element.innerHTML = sectionInner(section, context);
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
  onSelect,
  onInsertAt,
  onKeyDown,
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
  /** Keys pressed while the page has the focus, for the editor's shortcuts. */
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drawn = useRef(new Map<string, DrawnSection>());
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onSelect, onInsertAt, onKeyDown });
  handlers.current = { onSelect, onInsertAt, onKeyDown };

  // The frame's size follows the space it has.
  useLayoutEffect(() => {
    const element = boxRef.current;
    if (!element) return;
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
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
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
    return () => {
      frameDocument.removeEventListener("click", onClick);
      frameDocument.removeEventListener("keydown", onKey);
    };
  }, [ready]);

  // The theme's styles: written again only when the look changes.
  const css = useMemo(() => siteCss(look), [look]);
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
    reconcile(frameDocument, drawn.current, page, context);
  }, [page, context, ready]);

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
  const scale = Math.min(1, available / width);
  const frameHeight = Math.max(box.height - 32, 200) / scale;

  return (
    <div
      ref={boxRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-[color-mix(in_srgb,var(--canvas)_70%,var(--surface))]"
    >
      <div
        className="absolute top-4 left-1/2 origin-top overflow-hidden rounded-xl bg-white shadow-[0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent),0_24px_60px_-30px_rgb(0_0_0/.5)]"
        style={{
          width,
          height: frameHeight,
          transform: `translateX(-50%) scale(${scale})`,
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
