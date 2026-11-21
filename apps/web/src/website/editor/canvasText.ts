import type { SiteSection } from "@veolms/contracts";
import type { SettingUpdate } from "./pageDocument";

/**
 * Editing words where they stand on the page. The renderer draws plain
 * HTML and knows nothing of the editor, so after a section is drawn the
 * editor finds, for each of the section's words, the element that shows
 * exactly those words (and nothing else) and marks it with the setting it
 * comes from. Clicking a marked element of the selected section lets the
 * creator type there; every keystroke goes into that setting.
 *
 * A path names a setting: `heading`, `primary.label`, or `items#<id>.title`
 * for a field of one item of a list, found by the item's id.
 */

/** Settings that hold words a visitor reads. */
const NOT_WORDS = new Set([
  "id",
  "href",
  "src",
  "alt",
  "url",
  "tone",
  "spacing",
  "animation",
  "hideOn",
  "source",
  "mode",
  "kind",
  "endsAt",
  "courseId",
  "pageId",
  "features",
]);

interface WordsAt {
  path: string;
  words: string;
}

function collect(value: unknown, path: string, out: WordsAt[]) {
  if (typeof value === "string") {
    if (value.trim()) out.push({ path, words: value.trim() });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item && typeof item === "object" && typeof item.id === "string") {
        for (const [key, inner] of Object.entries(item)) {
          if (!NOT_WORDS.has(key)) {
            collect(inner, `${path}#${item.id}.${key}`, out);
          }
        }
      }
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      if (!NOT_WORDS.has(key)) collect(inner, `${path}.${key}`, out);
    }
  }
}

/** Every piece of words in a section's settings, with where it is stored. */
export function sectionWords(section: SiteSection): WordsAt[] {
  const out: WordsAt[] = [];
  for (const [key, value] of Object.entries(section.settings)) {
    if (!NOT_WORDS.has(key)) collect(value, key, out);
  }
  return out;
}

/** Marks the elements of a drawn section that show one setting's words. */
export function markEditableWords(element: HTMLElement, section: SiteSection) {
  const leaves = [
    ...element.querySelectorAll<HTMLElement>(
      "h1,h2,h3,h4,p,span,a,li,strong,em,small,summary,figcaption,blockquote,div,button,label",
    ),
  ].filter(
    (node) =>
      node.childElementCount === 0 &&
      !node.closest(".ed-bar, .ed-tag, .ed-hidden-note"),
  );
  for (const { path, words } of sectionWords(section)) {
    const match = leaves.find(
      (node) =>
        !node.hasAttribute("data-ed-field") &&
        (node.textContent ?? "").trim() === words,
    );
    if (match) match.setAttribute("data-ed-field", path);
  }
}

/**
 * The settings patch that writes `text` at `path`: the top setting, worked
 * out from its value when the edit lands.
 */
export function patchForWords(
  path: string,
  text: string,
): Record<string, SettingUpdate> {
  const steps = path.split(".");
  const [first, ...rest] = steps;
  const parse = (step: string) => {
    const [key, id] = step.split("#");
    return { key: key!, id };
  };
  const head = parse(first!);
  function write(value: unknown, at: number, id: string | undefined): unknown {
    if (id !== undefined) {
      if (!Array.isArray(value)) return value;
      return value.map((item: { id?: string }) =>
        item && item.id === id ? write(item, at, undefined) : item,
      );
    }
    if (at >= rest.length) return text;
    const step = parse(rest[at]!);
    const object = (value ?? {}) as Record<string, unknown>;
    return { ...object, [step.key]: write(object[step.key], at + 1, step.id) };
  }
  return {
    [head.key]: (current: unknown) =>
      head.id !== undefined || rest.length > 0
        ? write(current, 0, head.id)
        : text,
  };
}
