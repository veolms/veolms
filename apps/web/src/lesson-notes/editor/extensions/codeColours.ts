import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { AttrStep, type Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  currentCodeTheme,
  highlightCode,
  resolveShikiLanguage,
  watchCodeTheme,
  type HighlightedToken,
} from "../../../components/code/shikiTokens";

/**
 * Code in the notes editor in the reader's colours. While a key is handled
 * the plugin only moves the colours it has and notes which code blocks the
 * change touched; once typing has paused for `delayMs`, only those blocks
 * are coloured, off the key path. A colouring is put in only if the block's
 * text and language are still what was coloured, and never as an undo step.
 */

const CODE_BLOCK = "codeBlock";

interface CodeColoursState {
  decorations: DecorationSet;
  /** Code blocks waiting to be coloured, by position. */
  pending: readonly number[];
  /** Code blocks being coloured now, by run, kept up with every change. */
  running: ReadonlyMap<number, readonly number[]>;
}

interface ColouredBlock {
  /** Index in the run's positions. */
  index: number;
  text: string;
  language: unknown;
  /** Null: no language it can colour, so plain. */
  tokens: HighlightedToken[][] | null;
}

type CodeColoursMeta =
  | { type: "touch"; positions: number[] }
  | { type: "start"; run: number }
  | { type: "colour"; run: number; blocks: ColouredBlock[] };

export const codeColoursKey = new PluginKey<CodeColoursState>("codeColours");

function codeBlockPositions(doc: PmNode) {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === CODE_BLOCK) {
      positions.push(pos);
      return false;
    }
    return true;
  });
  return positions;
}

/** Follows positions through a change; a deleted one is dropped. */
function mapPositions(positions: readonly number[], mapping: Mapping) {
  const mapped: number[] = [];
  for (const pos of positions) {
    const result = mapping.mapResult(pos, 1);
    if (!result.deleted) mapped.push(result.pos);
  }
  return mapped;
}

/** The code blocks a change wrote into, in the changed document. */
function touchedCodeBlocks(tr: Transaction) {
  const { doc, mapping } = tr;
  const touched = new Set<number>();
  const note = (from: number, to: number) => {
    const start = Math.max(0, Math.min(from, to));
    const end = Math.min(doc.content.size, Math.max(from, to));
    doc.nodesBetween(start, end, (node, pos) => {
      if (node.type.name === CODE_BLOCK) {
        touched.add(pos);
        return false;
      }
      return true;
    });
  };
  mapping.maps.forEach((map, index) => {
    const rest = mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      note(rest.map(newStart, -1), rest.map(newEnd, 1));
    });
    // A language set on its own moves nothing, so it has no range.
    const step = tr.steps[index];
    if (step instanceof AttrStep) {
      const pos = rest.map(step.pos, 1);
      note(pos, pos + 1);
    }
  });
  return [...touched];
}

function tokenDecorations(
  tokens: HighlightedToken[][],
  start: number,
  text: string,
) {
  const decorations: Decoration[] = [];
  let offset = 0;
  tokens.forEach((line, lineIndex) => {
    if (lineIndex > 0) offset += 1;
    for (const token of line) {
      const end = offset + token.content.length;
      if (token.content.trim()) {
        const style = [
          token.color ? `color:${token.color}` : "",
          token.fontStyle === 1 ? "font-style:italic" : "",
          token.fontStyle === 2 ? "font-weight:700" : "",
        ]
          .filter(Boolean)
          .join(";");
        if (style) {
          decorations.push(
            Decoration.inline(start + offset, start + end, { style }),
          );
        }
      }
      offset = end;
    }
  });
  // Runs that do not add up to the text would colour the wrong letters.
  return offset === text.length ? decorations : [];
}

function colour(
  state: CodeColoursState,
  doc: PmNode,
  run: number,
  blocks: ColouredBlock[],
): CodeColoursState {
  const positions = state.running.get(run);
  const running = new Map(state.running);
  running.delete(run);
  if (!positions) return { ...state, running };
  let decorations = state.decorations;
  for (const block of blocks) {
    const pos = positions[block.index];
    if (pos === undefined) continue;
    const node = doc.nodeAt(pos);
    if (
      node?.type.name !== CODE_BLOCK ||
      node.textContent !== block.text ||
      node.attrs.language !== block.language
    ) {
      continue;
    }
    const start = pos + 1;
    const end = pos + node.nodeSize - 1;
    decorations = decorations.remove(decorations.find(start, end));
    if (block.tokens) {
      decorations = decorations.add(
        doc,
        tokenDecorations(block.tokens, start, block.text),
      );
    }
  }
  return { ...state, decorations, running };
}

function codeColoursPlugin(delayMs: number) {
  let nextRun = 0;
  return new Plugin<CodeColoursState>({
    key: codeColoursKey,
    state: {
      // Every code block once, when the editor opens.
      init: (_config, { doc }) => ({
        decorations: DecorationSet.empty,
        pending: codeBlockPositions(doc),
        running: new Map(),
      }),
      apply(tr, value) {
        let state = value;
        if (tr.docChanged) {
          const running = new Map<number, readonly number[]>();
          for (const [run, positions] of state.running) {
            running.set(run, mapPositions(positions, tr.mapping));
          }
          const pending = new Set(mapPositions(state.pending, tr.mapping));
          for (const pos of touchedCodeBlocks(tr)) pending.add(pos);
          state = {
            decorations: state.decorations.map(tr.mapping, tr.doc),
            pending: [...pending],
            running,
          };
        }
        const meta = tr.getMeta(codeColoursKey) as CodeColoursMeta | undefined;
        if (!meta) return state;
        if (meta.type === "touch") {
          return {
            ...state,
            pending: [...new Set([...state.pending, ...meta.positions])],
          };
        }
        if (meta.type === "start") {
          const running = new Map(state.running);
          running.set(meta.run, state.pending);
          return { ...state, pending: [], running };
        }
        return colour(state, tr.doc, meta.run, meta.blocks);
      },
    },
    props: {
      decorations: (state) => codeColoursKey.getState(state)?.decorations,
    },
    view(view) {
      let destroyed = false;
      let timer: number | undefined;

      const send = (meta: CodeColoursMeta) => {
        if (destroyed) return;
        view.dispatch(
          view.state.tr
            .setMeta(codeColoursKey, meta)
            .setMeta("addToHistory", false),
        );
      };

      const colourPending = async () => {
        timer = undefined;
        if (destroyed || !codeColoursKey.getState(view.state)?.pending.length) {
          return;
        }
        const run = (nextRun += 1);
        send({ type: "start", run });
        const { doc } = view.state;
        const positions = codeColoursKey.getState(view.state)?.running.get(run);
        if (!positions) return;
        const theme = currentCodeTheme();
        const blocks = await Promise.all(
          positions.map(async (pos, index): Promise<ColouredBlock | null> => {
            const node = doc.nodeAt(pos);
            if (node?.type.name !== CODE_BLOCK) return null;
            const text = node.textContent;
            const language = node.attrs.language as unknown;
            const shiki = resolveShikiLanguage(
              typeof language === "string" ? language : undefined,
            );
            const tokens = shiki
              ? await highlightCode(text, shiki, theme)
              : null;
            return { index, text, language, tokens };
          }),
        );
        // The look changed while colouring: that change colours again.
        if (destroyed || theme !== currentCodeTheme()) {
          send({ type: "colour", run, blocks: [] });
          return;
        }
        send({
          type: "colour",
          run,
          blocks: blocks.filter((block) => block !== null),
        });
      };

      const schedule = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void colourPending(), delayMs);
      };

      const stopWatching = watchCodeTheme(() =>
        send({ type: "touch", positions: codeBlockPositions(view.state.doc) }),
      );
      if (codeColoursKey.getState(view.state)?.pending.length) schedule();

      return {
        update(view, previous: EditorState) {
          const pending = codeColoursKey.getState(view.state)?.pending;
          if (!pending?.length) return;
          if (
            view.state.doc !== previous.doc ||
            pending !== codeColoursKey.getState(previous)?.pending
          ) {
            schedule();
          }
        },
        destroy() {
          destroyed = true;
          window.clearTimeout(timer);
          stopWatching();
        },
      };
    },
  });
}

export interface NoteCodeColoursOptions {
  /** How long typing must pause before code is coloured again. */
  delayMs: number;
}

/** Colours the notes editor's code blocks as the reader does. */
export const NoteCodeColours = Extension.create<NoteCodeColoursOptions>({
  name: "noteCodeColours",
  addOptions() {
    return { delayMs: 200 };
  },
  addProseMirrorPlugins() {
    return [codeColoursPlugin(this.options.delayMs)];
  },
});
