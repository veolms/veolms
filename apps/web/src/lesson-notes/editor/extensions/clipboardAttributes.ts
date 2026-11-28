import type { Attribute } from "@tiptap/core";

/**
 * A custom block's attributes travel in its HTML as one JSON attribute, so
 * a block copied and pasted inside the editor keeps them (a picture its
 * file, a callout its icon, columns their widths).
 *
 * What comes back is never trusted: HTML pasted from a web page can carry
 * the same attribute. Each node reads it in its parse rule's `getAttrs`
 * through the contract's own checks, and takes only what passes.
 */
export const NOTE_ATTRS = "data-note-attrs";

/** The HTML attribute that carries a node's attributes. */
export function writeNoteAttrs(
  attrs: Record<string, unknown>,
): Record<string, string> {
  return { [NOTE_ATTRS]: JSON.stringify(attrs) };
}

/** The attributes an element carries, or an empty object. Never throws. */
export function readNoteAttrs(element: HTMLElement): Record<string, unknown> {
  const raw = element.getAttribute(NOTE_ATTRS);
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Attributes set only through the parse rule's checked `getAttrs`: never
 * read straight from a same-named HTML attribute, never written one by one.
 */
export function checkedAttributes(
  defaults: Record<string, unknown>,
): Record<string, Partial<Attribute>> {
  return Object.fromEntries(
    Object.entries(defaults).map(([key, value]) => [
      key,
      { default: value, rendered: false, parseHTML: () => null },
    ]),
  );
}
