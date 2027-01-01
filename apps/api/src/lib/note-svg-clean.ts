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

const CSS_SPACE = new Set([" ", "\t", "\n", "\r", "\f"]);

/**
 * Every `url(...)` in the CSS kept when `keep(target)`, otherwise replaced
 * by `none`, in one left-to-right pass with plain searches (no pattern that
 * could backtrack over a long text). `null` when a `url(` cannot be read to
 * its closing bracket.
 */
function replaceCssUrls(
  css: string,
  keep: (target: string) => boolean,
): string | null {
  const lower = css.toLowerCase();
  let out = "";
  let from = 0;
  for (;;) {
    const at = lower.indexOf("url(", from);
    if (at === -1) return out + css.slice(from);
    let i = at + 4;
    while (i < css.length && CSS_SPACE.has(css[i]!)) i += 1;
    let target: string;
    const quote = css[i];
    if (quote === '"' || quote === "'") {
      const close = css.indexOf(quote, i + 1);
      if (close === -1) return null;
      target = css.slice(i + 1, close);
      i = close + 1;
    } else {
      const begin = i;
      while (
        i < css.length &&
        css[i] !== ")" &&
        css[i] !== '"' &&
        css[i] !== "'" &&
        !CSS_SPACE.has(css[i]!)
      ) {
        i += 1;
      }
      target = css.slice(begin, i);
    }
    while (i < css.length && CSS_SPACE.has(css[i]!)) i += 1;
    if (css[i] !== ")") return null;
    i += 1;
    out += css.slice(from, at) + (keep(target) ? css.slice(at, i) : "none");
    from = i;
  }
}

/** The CSS with every `@import` rule, up to its `;`, taken out in one pass. */
function removeCssImports(css: string): string {
  const lower = css.toLowerCase();
  let out = "";
  let from = 0;
  for (;;) {
    const at = lower.indexOf("@import", from);
    if (at === -1) return out + css.slice(from);
    out += css.slice(from, at);
    const end = css.indexOf(";", at);
    if (end === -1) return out;
    from = end + 1;
  }
}

/** A CSS escape's character; zero, a surrogate or past U+10FFFF read as U+FFFD. */
function cssEscapeChar(hex: string): string {
  const code = Number.parseInt(hex, 16);
  const valid =
    code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return String.fromCodePoint(valid ? code : 0xfffd);
}

/**
 * CSS with nothing that loads from outside the picture: `@import` rules are
 * removed and outside `url(...)` become `none`. CSS written with escapes
 * (`u\72l(`) is not read; it is dropped whole when it hides a load.
 *
 * A picture's CSS can be 150,000 characters and the save waits on it, so
 * every step is a single pass over the text.
 */
export function cleanSvgCss(css: string): string {
  const unescaped = css.replace(
    /\\([0-9a-f]{1,6})\s?|\\(.)/gi,
    (_, hex: string | undefined, char: string | undefined) =>
      hex ? cssEscapeChar(hex) : (char ?? ""),
  );
  if (
    unescaped !== css &&
    /url\(|@import|image-set\(|expression\(/i.test(unescaped)
  ) {
    return "";
  }
  if (/image-set\(|expression\(/i.test(css)) return "";
  // A `url(` that cannot be read to its end is not trusted.
  return replaceCssUrls(removeCssImports(css), isLocalCssReference) ?? "";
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
 * The text with the SVG namespace on its first `<svg` tag when that tag
 * names none. Found with plain searches: a pattern looking ahead to the
 * next `>` would rescan the text at every `<svg` of a crafted picture.
 */
function withSvgNamespace(svg: string): string {
  const at = svg.search(/<svg[\s/>]/);
  if (at === -1) return svg;
  const end = svg.indexOf(">", at);
  const tag = svg.slice(at, end === -1 ? undefined : end);
  if (/\sxmlns=/.test(tag)) return svg;
  return `${svg.slice(0, at + 4)} xmlns="${SVG_NS}"${svg.slice(at + 4)}`;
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
  const named = withSvgNamespace(svg);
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
