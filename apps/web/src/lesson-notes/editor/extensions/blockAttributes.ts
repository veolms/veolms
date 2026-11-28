import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import {
  NOTE_COLORS,
  noteHeadingIdSchema,
  noteInlineSchema,
  type NoteColor,
} from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import {
  NOTE_HEADING_CLASS,
  NOTE_HEADING_SPACE,
  noteBlockColorClass,
} from "../../blocks";

function readColor(element: HTMLElement): NoteColor | null {
  const value = element.getAttribute("data-note-color");
  return (NOTE_COLORS as readonly (string | null)[]).includes(value)
    ? (value as NoteColor)
    : null;
}

/** A code block's caption from its HTML: note text, or nothing. */
function readCaption(element: HTMLElement) {
  const raw = element.getAttribute("data-note-caption");
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) &&
      value.length > 0 &&
      value.length <= 5_000 &&
      value.every((segment) => noteInlineSchema.safeParse(segment).success)
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * The note's own attributes on the editor's ordinary blocks: a block
 * colour, a heading's id (made once, kept when the heading is renamed), a
 * code block's wrapping and caption, a table's header row and column.
 * Each is drawn with the reader's classes, so the page looks the same.
 */
export const NoteBlockAttributes = Extension.create({
  name: "noteBlockAttributes",

  addGlobalAttributes() {
    return [
      {
        types: [N.paragraph, N.heading, N.listItem, N.taskItem, N.blockquote],
        attributes: {
          color: {
            default: null,
            parseHTML: readColor,
            renderHTML: (attributes) =>
              attributes.color
                ? {
                    "data-note-color": attributes.color,
                    class: noteBlockColorClass(attributes.color as NoteColor),
                  }
                : {},
          },
        },
      },
      {
        types: [N.heading],
        attributes: {
          id: {
            default: null,
            parseHTML: (element) => {
              const id = element.getAttribute("data-note-id");
              return id && noteHeadingIdSchema.safeParse(id).success
                ? id
                : null;
            },
            renderHTML: (attributes) =>
              attributes.id ? { "data-note-id": attributes.id } : {},
          },
          // The reader's look for the level (it is not an attribute of its own).
          noteLook: {
            default: null,
            parseHTML: () => null,
            renderHTML: (attributes) => {
              const level = attributes.level as 1 | 2 | 3;
              return {
                class: `min-w-0 break-words ${NOTE_HEADING_CLASS[level] ?? ""} ${NOTE_HEADING_SPACE[level] ?? ""}`,
              };
            },
          },
        },
      },
      {
        types: [N.listItem],
        attributes: {
          // Only to-do items show it; kept on others as the note has it.
          checked: { default: null, rendered: false },
        },
      },
      {
        types: [N.codeBlock],
        attributes: {
          wrap: {
            default: false,
            parseHTML: (element) =>
              element.getAttribute("data-note-wrap") === "true",
            renderHTML: (attributes) =>
              attributes.wrap ? { "data-note-wrap": "true" } : {},
          },
          caption: {
            default: null,
            parseHTML: readCaption,
            renderHTML: (attributes) =>
              attributes.caption
                ? { "data-note-caption": JSON.stringify(attributes.caption) }
                : {},
          },
        },
      },
      {
        types: [N.table],
        attributes: {
          headerRow: {
            default: true,
            parseHTML: (element) => element.querySelector("th") !== null,
            renderHTML: (attributes) =>
              attributes.headerRow ? { "data-header-row": "" } : {},
          },
          headerColumn: {
            default: false,
            parseHTML: (element) => element.hasAttribute("data-header-column"),
            renderHTML: (attributes) =>
              attributes.headerColumn ? { "data-header-column": "" } : {},
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      // A heading copied inside the note brings its id along. Two headings
      // with one id would share a link, so the later one loses it and gets
      // its own when the notes are saved.
      new Plugin({
        key: new PluginKey("noteHeadingIds"),
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }
          const seen = new Set<string>();
          const tr = newState.tr;
          newState.doc.descendants((node, pos) => {
            if (node.type.name !== N.heading) return true;
            const id = node.attrs.id as string | null;
            if (!id) return false;
            if (seen.has(id)) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: null });
            } else {
              seen.add(id);
            }
            return false;
          });
          return tr.docChanged ? tr.setMeta("addToHistory", false) : null;
        },
      }),
    ];
  },
});
