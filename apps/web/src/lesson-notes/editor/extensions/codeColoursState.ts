import type { Node as PmNode } from "@tiptap/pm/model";
import { PluginKey, type StateField, type Transaction } from "@tiptap/pm/state";
import { AttrStep, type Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  maySessionBe,
  terminalSession,
  type TerminalLine,
} from "../../../components/code/terminalSession";
import {
  resolveShikiLanguage,
  type ShikiLanguage,
  type CodeGrammarState,
  type CodeTheme,
  type HighlightedToken,
} from "../../../components/code/shikiTokens";
import type { BlockPaint } from "./codeHighlights";

/**
 * The code colours plugin's state: the italic and bold decorations, the
 * code blocks waiting to be coloured, and what each block was coloured
 * from. Everything here runs while a key is handled, so it only maps
 * positions and notes which blocks a change touched.
 */

export const CODE_BLOCK = "codeBlock";

/**
 * The grammar a code block is coloured with: its language, or shell for a
 * plain block that starts lines with a prompt ("> node index.js"), as the
 * reader colours a terminal session.
 */
export function codeBlockGrammar(node: PmNode): ShikiLanguage | undefined {
  const attr = node.attrs.language as unknown;
  const language = resolveShikiLanguage(
    typeof attr === "string" ? attr : undefined,
  );
  if (language) return language;
  return terminalSession(node.textContent) ? "bash" : undefined;
}

/**
 * A plain or shell block's terminal session, as the reader finds it: its
 * prompts grey, its commands coloured, its output plain. Null otherwise.
 */
export function codeBlockSession(node: PmNode): TerminalLine[] | null {
  const attr = node.attrs.language as unknown;
  const language = resolveShikiLanguage(
    typeof attr === "string" ? attr : undefined,
  );
  return maySessionBe(language) ? terminalSession(node.textContent) : null;
}

/** What a block was last coloured from, kept to colour only what changed. */
export interface BlockMemo {
  language: string;
  theme: CodeTheme;
  /** The block's lines when it was coloured. */
  lines: readonly string[];
  /** Each line's colours; none for a line not coloured yet. */
  tokens: readonly (readonly HighlightedToken[] | undefined)[];
  /** The grammar before each step; the first is the start. */
  states: readonly (CodeGrammarState | undefined)[];
  /** Steps whose colours are in, for those lines. */
  done: number;
  /** Where the text has been changed since, in the document. */
  dirty: { from: number; to: number } | null;
  /** The block's ranges on the page; the same object as the memo moves. */
  paint: BlockPaint;
}

export interface CodeColoursState {
  decorations: DecorationSet;
  /** Code blocks waiting to be coloured, by position. */
  pending: readonly number[];
  memos: ReadonlyMap<number, BlockMemo>;
}

export type CodeColoursMeta =
  | { type: "touch"; positions: number[] }
  | { type: "done"; pos: number }
  | {
      type: "chunk";
      pos: number;
      text: string;
      language: unknown;
      from: number;
      to: number;
      decorations: Decoration[];
      memo: BlockMemo;
    };

export const codeColoursKey = new PluginKey<CodeColoursState>("codeColours");

export function codeBlockPositions(doc: PmNode) {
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

/** The code blocks a change wrote into, with where, in the changed doc. */
function touchedCodeBlocks(tr: Transaction) {
  const { doc, mapping } = tr;
  const touched = new Map<number, { from: number; to: number }>();
  const note = (from: number, to: number) => {
    const start = Math.max(0, Math.min(from, to));
    const end = Math.min(doc.content.size, Math.max(from, to));
    doc.nodesBetween(start, end, (node, pos) => {
      if (node.type.name !== CODE_BLOCK) return true;
      const seen = touched.get(pos);
      touched.set(pos, {
        from: Math.min(seen?.from ?? start, start),
        to: Math.max(seen?.to ?? end, end),
      });
      return false;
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
  return touched;
}

function mapMemos(
  memos: ReadonlyMap<number, BlockMemo>,
  tr: Transaction,
  touched: Map<number, { from: number; to: number }>,
) {
  const mapped = new Map<number, BlockMemo>();
  for (const [pos, memo] of memos) {
    const result = tr.mapping.mapResult(pos, 1);
    if (result.deleted) continue;
    const dirty = memo.dirty && {
      from: tr.mapping.map(memo.dirty.from, -1),
      to: tr.mapping.map(memo.dirty.to, 1),
    };
    const change = touched.get(result.pos);
    mapped.set(result.pos, {
      ...memo,
      dirty: change
        ? {
            from: Math.min(dirty?.from ?? change.from, change.from),
            to: Math.max(dirty?.to ?? change.to, change.to),
          }
        : dirty,
    });
  }
  return mapped;
}

/** Italic and bold for some coloured lines, with the length they cover. */
export function tokenDecorations(tokens: HighlightedToken[][], start: number) {
  const decorations: Decoration[] = [];
  let offset = 0;
  tokens.forEach((line, lineIndex) => {
    if (lineIndex > 0) offset += 1;
    for (const token of line) {
      const end = offset + token.content.length;
      // Highlights cannot set the font, so italic and bold (rare: regex
      // escapes, markdown) stay decorations. fontStyle is a set of flags:
      // 1 italic, 2 bold, both at once possible.
      const fontStyle = token.fontStyle ?? 0;
      const style = [
        fontStyle & 1 ? "font-style:italic" : "",
        fontStyle & 2 ? "font-weight:700" : "",
      ]
        .filter(Boolean)
        .join(";");
      if (style && token.content.trim()) {
        decorations.push(
          Decoration.inline(start + offset, start + end, { style }, { style }),
        );
      }
      offset = end;
    }
  });
  return { decorations, length: offset };
}

/** The inline style a font decoration was made with (kept in its spec). */
function styleOf(decoration: Decoration) {
  return (decoration.spec as { style?: string }).style;
}

function applyChunk(
  state: CodeColoursState,
  doc: PmNode,
  meta: Extract<CodeColoursMeta, { type: "chunk" }>,
): CodeColoursState {
  const node = doc.nodeAt(meta.pos);
  if (
    node?.type.name !== CODE_BLOCK ||
    node.textContent !== meta.text ||
    node.attrs.language !== meta.language
  ) {
    return state;
  }
  const found = state.decorations.find(meta.from, meta.to);
  // The same italic and bold as before (a theme switch, an unchanged
  // step): keep the set, so ProseMirror does not redraw the block.
  const same =
    found.length === meta.decorations.length &&
    found.every((old, index) => {
      const next = meta.decorations[index];
      return (
        next !== undefined &&
        old.from === next.from &&
        old.to === next.to &&
        styleOf(old) === styleOf(next)
      );
    });
  const decorations = same
    ? state.decorations
    : state.decorations.remove(found).add(doc, meta.decorations);
  const memos = new Map(state.memos);
  memos.set(meta.pos, meta.memo);
  return { ...state, decorations, memos };
}

/** A finished block keeps its colours; one with no known language loses them. */
function clearBlockIfPlain(
  state: CodeColoursState,
  doc: PmNode,
  pos: number,
): CodeColoursState {
  const node = doc.nodeAt(pos);
  if (node?.type.name !== CODE_BLOCK) return state;
  if (codeBlockGrammar(node)) return state;
  const memos = new Map(state.memos);
  memos.delete(pos);
  const found = state.decorations.find(pos + 1, pos + node.nodeSize - 1);
  return {
    ...state,
    decorations: found.length
      ? state.decorations.remove(found)
      : state.decorations,
    memos,
  };
}

export const codeColoursState: StateField<CodeColoursState> = {
  // Every code block once, when the editor opens.
  init: (_config, { doc }) => ({
    decorations: DecorationSet.empty,
    pending: codeBlockPositions(doc),
    memos: new Map(),
  }),
  apply(tr, value) {
    let state = value;
    if (tr.docChanged) {
      const touched = touchedCodeBlocks(tr);
      const pending = new Set(mapPositions(state.pending, tr.mapping));
      for (const pos of touched.keys()) pending.add(pos);
      state = {
        decorations: state.decorations.map(tr.mapping, tr.doc),
        pending: [...pending],
        memos: mapMemos(state.memos, tr, touched),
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
    if (meta.type === "chunk") return applyChunk(state, tr.doc, meta);
    return {
      ...clearBlockIfPlain(state, tr.doc, meta.pos),
      pending: state.pending.filter((pos) => pos !== meta.pos),
    };
  },
};
