/**
 * Cleaning of SVG pictures kept inside notes (course notes and learners'
 * notes), before they are saved or handed to the editor.
 *
 * Notes show these pictures only through `<img src="data:...">`, where a
 * browser never runs script. This is the second line of defence, for any
 * later use that draws the SVG inline or reads it elsewhere: what is saved
 * holds no script, no event handlers, no links or CSS that leave the
 * picture, and no foreignObject.
 *
 * The text is parsed as XML (a `data:` image is read as XML), cleaned by
 * DOMPurify's SVG allowlist, then by the link and CSS rules below, and
 * written back as XML.
 */
import { isNoteSvg, type LessonNoteDoc } from "@veolms/contracts";
import { walkNoteBlocks } from "@veolms/lesson-notes";
import createDOMPurify, { type Config } from "dompurify";
import { JSDOM } from "jsdom";

const SVG_NS = "http://www.w3.org/2000/svg";

const { window } = new JSDOM("");
const purify = createDOMPurify(
  window as unknown as Parameters<typeof createDOMPurify>[0],
);
const parser = new window.DOMParser();
const serializer = new window.XMLSerializer();

const ANIMATIONS = new Set([
  "animate",
  "set",
  "animateTransform",
  "animateMotion",
]);
const ANIMATION_VALUES = ["from", "to", "by", "values"];

const PURIFY_CONFIG: Config & { IN_PLACE: true } = {
  IN_PLACE: true,
  USE_PROFILES: { svg: true, svgFilters: true },
  // `use` draws a shape kept elsewhere in the picture (font glyphs,
  // repeated icons); animations are common in teaching diagrams. Their
  // links and target attributes are checked below.
  ADD_TAGS: ["use", ...ANIMATIONS],
  ADD_ATTR: [...ANIMATION_VALUES, "attributeName"],
  FORBID_TAGS: ["foreignObject", "script", "iframe", "embed", "object"],
};

/** A reference that stays inside the picture: `#id`, or an embedded raster image. */
function isLocalReference(value: string): boolean {
  const ref = value.trim();
  return (
    /^#[^\s]*$/.test(ref) ||
    /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/i.test(ref)
  );
}

/** An embedded font is a `data:` address too; only CSS may use one. */
function isLocalCssReference(value: string): boolean {
  return (
    isLocalReference(value) ||
    /^data:(?:font\/[a-z0-9.+-]+|application\/(?:x-)?font-[a-z0-9.+-]+);base64,[A-Za-z0-9+/=\s]*$/i.test(
      value.trim(),
    )
  );
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi;

/**
 * CSS with nothing that loads from outside the picture: `@import` rules are
 * removed and outside `url(...)` become `none`. CSS written with escapes
 * (`u\72l(`) is not read; it is dropped whole when it hides a load.
 */
export function cleanSvgCss(css: string): string {
  const unescaped = css.replace(
    /\\([0-9a-f]{1,6})\s?|\\(.)/gi,
    (_, hex: string | undefined, char: string | undefined) =>
      hex
        ? String.fromCodePoint(Number.parseInt(hex, 16) || 0xfffd)
        : (char ?? ""),
  );
  if (
    unescaped !== css &&
    /url\(|@import|image-set\(|expression\(/i.test(unescaped)
  ) {
    return "";
  }
  if (/image-set\(|expression\(/i.test(css)) return "";
  const cleaned = css
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(CSS_URL, (whole, dq?: string, sq?: string, bare?: string) =>
      isLocalCssReference(dq ?? sq ?? bare ?? "") ? whole : "none",
    );
  // A `url(` the pattern could not read is not trusted.
  const urls = cleaned.match(/url\(/gi)?.length ?? 0;
  const read = cleaned.match(CSS_URL)?.length ?? 0;
  return urls === read && !/@import/i.test(cleaned) ? cleaned : "";
}

function cleanElement(el: Element): void {
  if (ANIMATIONS.has(el.localName)) {
    const target = (el.getAttribute("attributeName") ?? "")
      .trim()
      .toLowerCase();
    if (
      target.includes("href") ||
      target.startsWith("on") ||
      target === "style"
    ) {
      el.remove();
      return;
    }
    for (const name of ANIMATION_VALUES) {
      const value = el.getAttribute(name);
      if (
        value !== null &&
        /url\(/i.test(value) &&
        cleanSvgCss(value) !== value
      ) {
        el.removeAttribute(name);
      }
    }
  }
  for (const attr of [...el.attributes]) {
    const name = attr.localName.toLowerCase();
    if (name.startsWith("on")) {
      el.removeAttributeNode(attr);
    } else if (name === "href" && !isLocalReference(attr.value)) {
      el.removeAttributeNode(attr);
    } else if (name === "style") {
      const css = cleanSvgCss(attr.value);
      if (css !== attr.value) {
        if (css.trim()) attr.value = css;
        else el.removeAttributeNode(attr);
      }
    } else if (/url\(/i.test(attr.value)) {
      // Presentation attributes (`fill`, `clip-path`, `marker-end`, ...).
      const css = cleanSvgCss(attr.value);
      if (css !== attr.value) el.removeAttributeNode(attr);
    }
  }
  if (el.localName === "style") {
    const css = cleanSvgCss(el.textContent ?? "");
    if (css !== el.textContent) el.textContent = css;
  }
  for (const child of [...el.children]) cleanElement(child);
}

/**
 * The SVG with script, event handlers, outside links, outside CSS and
 * foreignObject removed, as XML text; `null` when the text is not an SVG
 * that can be read (not XML, not an `<svg>` root, or declaring entities).
 */
export function cleanNoteSvg(svg: string): string | null {
  // Entity declarations are expanded by the parser (a few lines can grow
  // to gigabytes); a drawing never needs them.
  if (/<!ENTITY/i.test(svg)) return null;
  // A root without the SVG namespace is not drawn as an image at all;
  // naming it keeps the picture and lets the cleaner read it.
  const named = svg.replace(
    /<svg\b(?![^>]*\sxmlns=)/,
    `<svg xmlns="${SVG_NS}"`,
  );
  const doc = parser.parseFromString(named, "image/svg+xml");
  const root = doc.documentElement;
  if (
    doc.getElementsByTagName("parsererror").length > 0 ||
    root.localName !== "svg" ||
    root.namespaceURI !== SVG_NS
  ) {
    return null;
  }
  try {
    purify.sanitize(root, PURIFY_CONFIG);
  } catch {
    return null;
  }
  cleanElement(root);
  const out = serializer.serializeToString(root);
  return isNoteSvg(out) ? out : null;
}

/**
 * Cleans, in place, every SVG in a note document: image blocks and callout
 * icons. Returns the document, or `null` when one SVG cannot be read.
 */
export function cleanNoteDocSvgs(doc: LessonNoteDoc): LessonNoteDoc | null {
  let readable = true;
  walkNoteBlocks(doc.blocks, (block) => {
    if (!readable) return;
    if (block.type === "image" && block.svg !== undefined) {
      const svg = cleanNoteSvg(block.svg);
      if (svg === null) readable = false;
      else block.svg = svg;
    } else if (
      block.type === "callout" &&
      block.icon !== null &&
      typeof block.icon === "object"
    ) {
      const svg = cleanNoteSvg(block.icon.svg);
      if (svg === null) readable = false;
      else block.icon = { svg };
    }
  });
  return readable ? doc : null;
}
