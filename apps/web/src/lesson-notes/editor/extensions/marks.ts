import { Mark, mergeAttributes } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import { NOTE_COLORS, type NoteColor } from "@veolms/contracts";
import { TIPTAP_MARK } from "@veolms/lesson-notes";
import {
  isNoteBackgroundColor,
  NOTE_INLINE_CODE_CLASS,
  noteColorClass,
} from "../../blocks";

/**
 * Inline code. Tiptap's own code mark shuts out every other mark; a note's
 * code may also be bold, coloured or a link (Notion allows it), so here it
 * shuts out none.
 */
export const NoteCode = Code.extend({
  excludes: "",
}).configure({ HTMLAttributes: { class: NOTE_INLINE_CODE_CLASS } });

function colorMark(name: string, background: boolean) {
  return Mark.create({
    name,
    addAttributes() {
      return {
        value: {
          default: null,
          parseHTML: (element) => element.getAttribute("data-note-color"),
        },
      };
    },
    parseHTML() {
      return [
        {
          tag: "span[data-note-color]",
          getAttrs: (element) => {
            const value = element.getAttribute("data-note-color");
            return (NOTE_COLORS as readonly (string | null)[]).includes(
              value,
            ) && isNoteBackgroundColor(value as NoteColor) === background
              ? null
              : false;
          },
        },
      ];
    },
    renderHTML({ HTMLAttributes, mark }) {
      const value = mark.attrs.value as NoteColor | null;
      return [
        "span",
        mergeAttributes(HTMLAttributes, {
          "data-note-color": value,
          class: background
            ? `${noteColorClass(value ?? undefined)} rounded-[0.25rem] px-[0.15em] box-decoration-clone`
            : noteColorClass(value ?? undefined),
        }),
        0,
      ];
    },
  });
}

/** A Notion text colour (`blue`), as the reader draws it. */
export const NoteTextColor = colorMark(TIPTAP_MARK.textColor, false);
/** A Notion background colour (`blue_background`). */
export const NoteBackgroundColor = colorMark(TIPTAP_MARK.backgroundColor, true);

/**
 * Inline LaTeX from a paste. The toolbar cannot make it, but it is kept, and
 * shown as its source in a code chip (the reader draws the formula).
 */
export const InlineMath = Mark.create({
  name: TIPTAP_MARK.inlineMath,
  excludes: "",
  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-latex") ?? "",
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "code[data-latex]",
        // Before the inline code mark's `code` rule, which would take it.
        priority: 60,
        getAttrs: (element) => {
          const latex = element.getAttribute("data-latex") ?? "";
          return latex.length > 0 && latex.length <= 10_000 ? null : false;
        },
      },
    ];
  },
  renderHTML({ mark }) {
    return [
      "code",
      {
        "data-latex": mark.attrs.latex as string,
        title: "LaTeX",
        class: NOTE_INLINE_CODE_CLASS,
      },
      0,
    ];
  },
});
