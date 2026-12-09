import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import {
  NOTE_COLORS,
  noteHeadingIdSchema,
  noteInlineSchema,
  type NoteColor,
} from "@veolms/contracts";
import { newHeadingId, TIPTAP_NODE as N } from "@veolms/lesson-notes";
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

/** A heading or an idea: the blocks a link can point at. */
function isAnchor(node: PmNode): boolean {
  return node.type.name === N.heading || node.type.name === N.idea;
}

/** The words an id is made from: a heading's own, an idea's question's. */
function anchorWords(node: PmNode): string {
  const text =
    node.type.name === N.idea
      ? node.firstChild?.type.name === N.ideaQuestion
        ? node.firstChild.textContent
        : ""
      : node.textContent;
  return text.trim();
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
          fileName: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-note-file-name"),
            renderHTML: (attributes) =>
              attributes.fileName
                ? { "data-note-file-name": attributes.fileName }
                : {},
          },
          lineNumbers: {
            default: false,
            parseHTML: (element) =>
              element.getAttribute("data-note-line-numbers") === "true",
            renderHTML: (attributes) =>
              attributes.lineNumbers
                ? { "data-note-line-numbers": "true" }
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
      // Every heading gets its link id once, from its words, as soon as it
      // has words; renaming it later keeps the id. An idea is not named
      // here: each key is a change of its own, so its question would be
      // named by its first letter. An idea without an id is named on save,
      // from its whole question (`toDoc`). Ideas and headings share one id
      // space. A heading or idea copied inside the note brings its id
      // along: the one that had the id keeps it and the copy gets a new one.
      new Plugin({
        key: new PluginKey("noteHeadingIds"),
        appendTransaction(transactions, oldState, newState) {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }
          const mapping = new Mapping();
          for (const transaction of transactions) {
            mapping.appendMapping(transaction.mapping);
          }
          // Where each id's heading or idea was before, mapped to where it
          // is now.
          const owners = new Map<string, number>();
          oldState.doc.descendants((node, pos) => {
            if (!isAnchor(node)) return true;
            const id = node.attrs.id as string | null;
            if (id && !owners.has(id)) {
              const mapped = mapping.mapResult(pos, 1);
              if (!mapped.deleted) owners.set(id, mapped.pos);
            }
            return node.type.name !== N.heading;
          });

          const anchors: { node: PmNode; pos: number; id: string | null }[] =
            [];
          newState.doc.descendants((node, pos) => {
            if (!isAnchor(node)) return true;
            anchors.push({ node, pos, id: node.attrs.id as string | null });
            // An idea's blocks may hold headings of their own.
            return node.type.name !== N.heading;
          });
          const byId = new Map<string, number[]>();
          for (const anchor of anchors) {
            if (!anchor.id) continue;
            byId.set(anchor.id, [...(byId.get(anchor.id) ?? []), anchor.pos]);
          }
          const taken = new Set(byId.keys());
          const keeperOf = (id: string, positions: number[]) => {
            const owner = owners.get(id);
            return owner !== undefined && positions.includes(owner)
              ? owner
              : positions[0];
          };

          const tr = newState.tr;
          for (const anchor of anchors) {
            const words = anchorWords(anchor.node);
            let id = anchor.id;
            if (id) {
              const positions = byId.get(id)!;
              if (
                positions.length < 2 ||
                keeperOf(id, positions) === anchor.pos
              ) {
                continue;
              }
              id = null;
            }
            const isIdea = anchor.node.type.name === N.idea;
            // A new idea waits for the save; a new heading with no words
            // yet waits for its words.
            if (!anchor.id && (isIdea || !words)) continue;
            if (isIdea && !words) {
              // A copied idea with no question yet: named on save.
              tr.setNodeMarkup(anchor.pos, undefined, {
                ...anchor.node.attrs,
                id: null,
              });
              continue;
            }
            const fresh = newHeadingId(words, taken);
            taken.add(fresh);
            tr.setNodeMarkup(anchor.pos, undefined, {
              ...anchor.node.attrs,
              id: fresh,
            });
          }
          return tr.docChanged ? tr.setMeta("addToHistory", false) : null;
        },
      }),
    ];
  },
});
